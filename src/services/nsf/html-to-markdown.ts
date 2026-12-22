/**
 * @fileoverview Turns the rich-text HTML of a project outcomes report into Markdown without contact
 * details.
 * @module services/nsf/html-to-markdown
 */

import { escapeMarkdownInline, markdownImage, markdownLink } from '@cyanheads/mcp-ts-core/utils';
import { Parser } from 'htmlparser2';
import { findContacts, hasContacts, maskContacts } from './contact-details.js';

/** Relative addresses in a report are relative to NSF's site. */
const BASE_URL = 'https://www.nsf.gov';

const BLOCK_TAGS = new Set(
  'address article aside blockquote center dd div dl dt figcaption figure footer h1 h2 h3 h4 h5 h6 header hr main p pre section table tr'.split(
    ' ',
  ),
);
const BOLD_TAGS = new Set(['b', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'th']);
const ITALIC_TAGS = new Set(['em', 'i']);
/** Word and the editor write some of these with a namespace, as in `mce:style`. */
const DROPPED_TAG = /^(?:\w+:)?(?:script|style|xml)$/;

/** A stretch of a paragraph with one format, a line break, or an image already in Markdown. */
type Run =
  | { type: 'text'; bold: boolean; italic: boolean; link: Link | undefined; text: string }
  | { type: 'break' }
  | { type: 'image'; markdown: string };

type TextRun = Extract<Run, { type: 'text' }>;

/** One `<a>`; runs of the same link share the object. */
interface Link {
  url: string;
}

interface Block {
  /** Whether the block opens a list item, which joins the item before it without a blank line. */
  isItem: boolean;
  text: string;
}

interface List {
  /** Columns the item's own text starts at. */
  indent: number;
  /** Opened by an item without a list around it, so it ends with that item. */
  isImplied: boolean;
  /** Number of the next item, or `undefined` in an unordered list. */
  next: number | undefined;
}

/** The report as Markdown; empty when the HTML holds no text or image. */
export function htmlToMarkdown(html: string): string {
  const blocks: Block[] = [];
  const lists: List[] = [];
  let runs: Run[] = [];
  /** Marker waiting for the current item's first text, as in `  - `. */
  let marker: string | undefined;
  let boldDepth = 0;
  let italicDepth = 0;
  let droppedDepth = 0;
  let link: Link | undefined;
  /** A photo-gallery link, which stands for the full-size image its thumbnail opens. */
  let gallery: { title: string; url: string } | undefined;

  const flush = () => {
    const paragraphs = renderRuns(runs, lists.length > 0);
    runs = [];
    for (const paragraph of paragraphs) {
      const rest = ' '.repeat(lists.at(-1)?.indent ?? 0);
      blocks.push({
        isItem: marker !== undefined,
        text: (marker ?? rest) + paragraph.replaceAll('\n', `\n${rest}`),
      });
      marker = undefined;
    }
  };
  /** Ends a block. Inside a list item, a block is a new line of the item. */
  const endBlock = () => {
    if (lists.length > 0) runs.push({ type: 'break' });
    else flush();
  };
  const startList = (list: Pick<List, 'isImplied' | 'next'>) => {
    flush();
    lists.push({ ...list, indent: lists.at(-1)?.indent ?? 0 });
  };
  const endList = () => {
    flush();
    marker = undefined;
    lists.pop();
  };
  const startItem = () => {
    if (lists.length === 0) startList({ isImplied: true, next: undefined });
    else flush();
    const list = lists.at(-1) as List;
    const parentIndent = lists.at(-2)?.indent ?? 0;
    const bullet = list.next === undefined ? '- ' : `${list.next++}. `;
    list.indent = parentIndent + bullet.length;
    marker = ' '.repeat(parentIndent) + bullet;
  };

  const parser = new Parser({
    onopentag(name, attributes) {
      if (droppedDepth > 0 || isDropped(name, attributes)) {
        droppedDepth++;
        return;
      }
      if (BOLD_TAGS.has(name)) boldDepth++;
      if (ITALIC_TAGS.has(name)) italicDepth++;
      if (BLOCK_TAGS.has(name)) endBlock();
      else if (name === 'br') runs.push({ type: 'break' });
      else if (name === 'ul') startList({ isImplied: false, next: undefined });
      else if (name === 'ol') startList({ isImplied: false, next: 1 });
      else if (name === 'li') startItem();
      else if (name === 'a') {
        const original = attributes.original && resolveUrl(attributes.original);
        if (original) gallery = { title: attributes.title ?? '', url: original };
        else {
          const url = attributes.href && resolveUrl(attributes.href);
          link = url ? { url } : undefined;
        }
      } else if (name === 'img') {
        const url = gallery?.url ?? resolveUrl(attributes.src ?? '');
        const alt = maskContacts(attributes.alt || gallery?.title || '');
        if (url) runs.push({ type: 'image', markdown: markdownImage(alt, url) });
      }
    },
    ontext(text) {
      if (droppedDepth > 0) return;
      runs.push({ type: 'text', bold: boldDepth > 0, italic: italicDepth > 0, link, text });
    },
    onclosetag(name) {
      if (droppedDepth > 0) {
        droppedDepth--;
        return;
      }
      if (BOLD_TAGS.has(name)) boldDepth--;
      if (ITALIC_TAGS.has(name)) italicDepth--;
      if (BLOCK_TAGS.has(name)) endBlock();
      else if (name === 'ul' || name === 'ol') endList();
      else if (name === 'li') {
        if (lists.at(-1)?.isImplied) endList();
        else flush();
        marker = undefined;
      } else if (name === 'td' || name === 'th') {
        runs.push({ type: 'text', bold: false, italic: false, link: undefined, text: ' ' });
      } else if (name === 'a') {
        link = undefined;
        gallery = undefined;
      }
    },
  });
  parser.write(html);
  parser.end();
  flush();

  return blocks.reduce((markdown, block, index) => {
    const separator = block.isItem && blocks[index - 1]?.isItem ? '\n' : '\n\n';
    return index === 0 ? block.text : markdown + separator + block.text;
  }, '');
}

/** Markup that isn't part of the report: code, Office data, and the gallery's image counter. */
function isDropped(name: string, attributes: Record<string, string>): boolean {
  return DROPPED_TAG.test(name) || /\bphotoCount\b/.test(attributes.class ?? '');
}

/**
 * An absolute web address, or `undefined` for one that leads nowhere useful (a page anchor, a
 * script, an inline image) or holds an email address or phone number.
 */
function resolveUrl(address: string): string | undefined {
  const trimmed = address.trim();
  if (trimmed === '' || trimmed.startsWith('#') || hasContacts(trimmed)) return;
  const url = URL.parse(trimmed, BASE_URL);
  return url?.protocol === 'https:' || url?.protocol === 'http:' ? url.href : undefined;
}

/** Paragraphs of one block. Blank lines split it, except in a list item. */
function renderRuns(runs: Run[], isItem: boolean): string[] {
  const lines = splitLines(maskRuns(runs)).map(renderLine);
  if (isItem) {
    const text = lines.filter((line) => line !== '').join('\\\n');
    return text ? [text] : [];
  }
  const paragraphs: string[] = [];
  let startsParagraph = true;
  for (const line of lines) {
    if (line === '') startsParagraph = true;
    else if (startsParagraph) {
      paragraphs.push(line);
      startsParagraph = false;
    } else paragraphs.push(`${paragraphs.pop()}\\\n${line}`);
  }
  return paragraphs;
}

/** Replaces contact details found in the block's plain text, however tags divide them. */
function maskRuns(runs: Run[]): Run[] {
  const plain = runs.map((run) => (run.type === 'text' ? run.text : '\n')).join('');
  const contacts = findContacts(plain);
  if (contacts.length === 0) return runs;
  let start = 0;
  return runs.flatMap((run): Run[] => {
    const length = run.type === 'text' ? run.text.length : 1;
    const from = start;
    const to = from + length;
    start = to;
    const inside = contacts.filter((contact) => contact.start < to && contact.end > from);
    if (run.type !== 'text') return inside.length > 0 ? [] : [run];
    let text = '';
    let position = from;
    for (const contact of inside) {
      text += run.text.slice(position - from, Math.max(0, contact.start - from));
      if (contact.start >= from) text += contact.replacement;
      position = Math.min(to, contact.end);
    }
    return [{ ...run, text: text + run.text.slice(position - from) }];
  });
}

function splitLines(runs: Run[]): Exclude<Run, { type: 'break' }>[][] {
  const lines: Exclude<Run, { type: 'break' }>[][] = [[]];
  for (const run of runs) {
    if (run.type === 'break') lines.push([]);
    else lines.at(-1)?.push(run);
  }
  return lines;
}

/** One line of Markdown. White space collapses across runs, as a browser shows it. */
function renderLine(runs: Exclude<Run, { type: 'break' }>[]): string {
  const merged: Exclude<Run, { type: 'break' }>[] = [];
  for (const run of runs) {
    const last = merged.at(-1);
    if (run.type === 'text' && last?.type === 'text' && hasSameFormat(run, last))
      merged[merged.length - 1] = { ...last, text: last.text + run.text };
    else merged.push(run);
  }

  let line = '';
  for (const [index, run] of merged.entries()) {
    if (run.type === 'image') {
      line += run.markdown;
      continue;
    }
    const text = run.text.replace(/\s+/g, ' ');
    const core = text.trim();
    if (text.startsWith(' ') && line !== '' && !line.endsWith(' ')) line += ' ';
    if (core === '') continue;
    const next = merged[index + 1];
    const following = text.endsWith(' ') || next?.type !== 'text' ? ' ' : next.text.charAt(0);
    line += renderText(run, core, line.at(-1) ?? ' ', following);
    if (text.endsWith(' ')) line += ' ';
  }
  return line.trim();
}

function hasSameFormat(a: TextRun, b: TextRun): boolean {
  return (
    a.link === b.link && (a.link !== undefined || (a.bold === b.bold && a.italic === b.italic))
  );
}

/** `core` with its link or emphasis, given the characters it will sit between. */
function renderText(run: TextRun, core: string, before: string, after: string): string {
  if (run.link) return markdownLink(core, run.link.url);
  const mark = (run.bold ? '**' : '') + (run.italic ? '*' : '');
  const text = escapeMarkdownInline(core);
  return mark && canEmphasize(core, before, after) ? mark + text + mark : text;
}

/**
 * Whether CommonMark would read asterisks around `core` as emphasis. A mark between a letter and
 * punctuation is read as a literal asterisk, and so can be one that touches another mark.
 */
function canEmphasize(core: string, before: string, after: string): boolean {
  const isPunctuation = (character: string) => /[\p{P}\p{S}]/u.test(character);
  const isEdge = (character: string) => character.trim() === '' || isPunctuation(character);
  return (
    before !== '*' &&
    (!isPunctuation(core.charAt(0)) || isEdge(before)) &&
    (!isPunctuation(core.at(-1) ?? '') || isEdge(after))
  );
}
