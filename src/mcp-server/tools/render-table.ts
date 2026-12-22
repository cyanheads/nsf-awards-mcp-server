/**
 * @fileoverview Markdown tables, shared by the tools that return figures or SQL results.
 * @module mcp-server/tools/render-table
 */

/**
 * A table of cells that are escaped already.
 * @param numeric How many of the last columns align right.
 */
export function renderTable(columns: string[], rows: string[][], numeric = 0): string {
  const line = (cells: string[]) => `| ${cells.join(' | ')} |`;
  const alignment = columns.map((_, index) => (index < columns.length - numeric ? ':--' : '--:'));
  return [columns, alignment, ...rows].map(line).join('\n');
}
