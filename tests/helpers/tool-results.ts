/**
 * @fileoverview Reads both surfaces of a tool result.
 * @module tests/helpers/tool-results
 */

import type { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect } from 'vitest';

export type ToolResult = Awaited<ReturnType<typeof runToolContract>>;

/** All text of `content[]`. */
export function textOf(result: ToolResult): string {
  return result.content.map((block) => (block.type === 'text' ? block.text : '')).join('\n');
}

/** Both surfaces of a call that worked. */
export function successOf<Output>(result: ToolResult): { output: Output; text: string } {
  expect(result.isError, textOf(result)).toBeFalsy();
  // A client gets JSON, which has no key for an undefined value.
  return { output: JSON.parse(JSON.stringify(result.structuredContent)), text: textOf(result) };
}

export interface ToolError {
  code: number;
  data: Record<string, unknown> & { reason?: string; recovery?: { hint: string } };
  message: string;
}

/** Both surfaces of a call that failed. */
export function errorOf(result: ToolResult): { error: ToolError; text: string } {
  expect(result.isError, textOf(result)).toBe(true);
  const { error } = result.structuredContent as { error: ToolError };
  return { error, text: textOf(result) };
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
