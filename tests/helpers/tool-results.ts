/**
 * @fileoverview Reads both surfaces of a tool result.
 * @module tests/helpers/tool-results
 */

import type { runToolContract } from '@cyanheads/mcp-ts-core/testing';

export type ToolResult = Awaited<ReturnType<typeof runToolContract>>;

/** All text of `content[]`. */
export function textOf(result: ToolResult): string {
  return result.content.map((block) => (block.type === 'text' ? block.text : '')).join('\n');
}

/** Text without the marks Markdown adds, for comparing with a plain value. */
export function unescapeMarkdown(markdown: string): string {
  return markdown
    .replace(/\\([!-/:-@[-`{-~])/g, '$1')
    .replace(/&#(\d+);/g, (_match, code: string) => String.fromCodePoint(Number(code)));
}

/** Every string, number, and boolean in a value, with the path that leads to it. */
export function leavesOf(value: unknown, path = ''): { path: string; value: unknown }[] {
  if (value === undefined) return [];
  if (typeof value !== 'object' || value === null) return [{ path, value }];
  return Object.entries(value).flatMap(([key, child]) => leavesOf(child, `${path}/${key}`));
}
