/**
 * @fileoverview Lists the SQL tables on a canvas with the set of awards behind each.
 * @module mcp-server/tools/definitions/dataframe-describe.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { CanvasIdSchema } from '@cyanheads/mcp-ts-core/canvas';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { CohortRecordSchema, getCohortTables } from '@/services/cohort/cohort-tables.js';
import { dollars, field, joinFields, renderAppliedFilters } from '../render-award.js';
import { renderTable } from '../render-table.js';
import { sqlOnly } from '../sql-only.js';

const TableSchema = z.object({
  name: z.string().describe('Table name for SQL.'),
  row_count: z.number().describe('Rows in the table.'),
  columns: z
    .array(
      z
        .object({
          name: z.string().describe('Column name.'),
          type: z.string().describe("DuckDB's name for the type."),
        })
        .describe('One column.'),
    )
    .describe('Columns in order.'),
  cohort: CohortRecordSchema.optional().describe('Set of awards the table was made from.'),
});

export const dataframeDescribeTool = sqlOnly(
  tool('nsf_dataframe_describe', {
    title: 'Describe funding tables',
    description:
      "List the tables nsf_analyze_funding staged on a canvas, with their columns, types, row counts, and the filters behind each set of awards. Each analysis adds a pair: awards_<suffix>, one row per award, and obligations_<suffix>, one row per award and fiscal year. Join obligations.award_id to awards.id. obligations leaves out money that NSF does not split by year. Money columns are dollars. Code columns hold comma-separated lists: program_element_codes LIKE '%127100%'.",
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    input: z.object({
      canvas_id: CanvasIdSchema.describe('Canvas from an nsf_analyze_funding response.'),
    }),
    output: z.object({
      canvas_id: z.string().describe('The canvas.'),
      expires_at: z
        .string()
        .describe('When the canvas expires if it is not used again (ISO 8601).'),
      tables: z.array(TableSchema.describe('One table.')).describe('Every table on the canvas.'),
    }),
    errors: [
      {
        reason: 'canvas_not_found',
        code: JsonRpcErrorCode.NotFound,
        when: 'The canvas is unknown or expired.',
        recovery: 'Call nsf_analyze_funding to stage awards, then use the canvas_id it returns.',
      },
    ],

    async handler({ canvas_id: canvasId }, ctx) {
      const sql = getCohortTables();
      const canvas = await sql.find(canvasId, ctx);
      if (!canvas) throw ctx.fail('canvas_not_found', 'This canvas is unknown or has expired.');
      const tables = await canvas.describe({ signal: ctx.signal });
      const cohorts = await sql.cohortsOf(
        canvasId,
        tables.map(({ name }) => name),
        ctx,
      );
      return {
        canvas_id: canvasId,
        expires_at: canvas.expiresAt,
        tables: tables.map(({ columns, name, rowCount }) => ({
          name,
          row_count: rowCount,
          columns: columns.map((column) => ({
            name: column.name,
            type: column.engineType ?? column.type,
          })),
          cohort: cohorts.get(name),
        })),
      };
    },

    format: (result) => {
      const parts = [
        joinFields([
          `**Canvas:** \`${result.canvas_id}\``,
          field('Expires', result.expires_at),
          field('Tables', String(result.tables.length)),
        ]),
        ...result.tables.flatMap(({ cohort, columns, name, row_count }) => [
          `### ${escapeMarkdownInline(name)}`,
          field('Rows', String(row_count)),
          cohort && renderAppliedFilters(cohort.filters),
          cohort &&
            joinFields([
              field('Matching awards', String(cohort.cohort_total)),
              field('Awards read', String(cohort.awards_read)),
              field('Obligated', dollars(cohort.obligated_total)),
              field('In fiscal year', cohort.fiscal_year?.toString()),
              field('Read', cohort.read_at),
            ]),
          renderTable(
            ['Column', 'Type'],
            columns.map((column) => [
              escapeMarkdownInline(column.name),
              escapeMarkdownInline(column.type),
            ]),
          ),
        ]),
      ];
      return [{ type: 'text', text: parts.filter(Boolean).join('\n\n') }];
    },
  }),
);
