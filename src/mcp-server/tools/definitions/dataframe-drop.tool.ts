/**
 * @fileoverview Drops one SQL table from a canvas.
 * @module mcp-server/tools/definitions/dataframe-drop.tool
 */

import { disabledTool, tool, z } from '@cyanheads/mcp-ts-core';
import { CanvasIdSchema } from '@cyanheads/mcp-ts-core/canvas';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { dropsTables } from '@/config/server-config.js';
import { getCohortTables } from '@/services/cohort/cohort-tables.js';
import { sqlOnly } from '../sql-only.js';

const definition = tool('nsf_dataframe_drop', {
  title: 'Drop a funding table',
  description: 'Drop one table from a canvas. Other tables stay, and a canvas expires by itself.',
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: false,
  },
  input: z.object({
    canvas_id: CanvasIdSchema.describe('Canvas that holds the table.'),
    // SQL finds a table in any letter case, and every name here is in lower case.
    table_name: z
      .string()
      .trim()
      .toLowerCase()
      .min(1)
      .describe('Table to drop, as nsf_dataframe_describe lists it.'),
  }),
  output: z.object({
    table_name: z.string().describe('The table.'),
    dropped: z.boolean().describe('False when the canvas has no such table.'),
  }),
  errors: [
    {
      reason: 'canvas_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'The canvas is unknown or expired.',
      recovery: 'Nothing needs dropping: that canvas and its tables are already gone.',
    },
  ],

  async handler({ canvas_id: canvasId, table_name: name }, ctx) {
    const canvas = await getCohortTables().find(canvasId, ctx);
    if (!canvas) throw ctx.fail('canvas_not_found', 'This canvas is unknown or has expired.');
    // Looked up first, because the canvas throws for a name no table could have.
    const tables = await canvas.describe({ signal: ctx.signal });
    const isThere = tables.some((table) => table.name === name);
    return { table_name: name, dropped: isThere && (await canvas.drop(name)) };
  },

  format: ({ dropped, table_name }) => [
    {
      type: 'text',
      text: `**${escapeMarkdownInline(table_name)}** ${dropped ? 'was dropped.' : 'is not on this canvas, so nothing was dropped.'}`,
    },
  ],
});

export const dataframeDropTool = sqlOnly(
  dropsTables()
    ? definition
    : disabledTool(definition, {
        hint: 'NSF_DATAFRAME_DROP_ENABLED=true',
        reason: 'Dropping tables is turned off in this deployment.',
      }),
);
