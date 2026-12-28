/**
 * @fileoverview Turns the rich-text HTML of a project outcomes report into Markdown without contact
 * details. Work and output grow in step with the report, whatever its markup.
 * @module services/nsf/html-to-markdown
 */

import { escapeMarkdownInline, markdownImage, markdownLink } from '@cyanheads/mcp-ts-core/utils';
import { Parser } from 'htmlparser2';
import { findContacts, hasContacts, maskContacts } from './contact-details.js';

/** Relative addresses in a report are relative to NSF's site. */
const BASE_URL = 'https://www.nsf.gov';

/** Lists inside lists that are indented. An item of a deeper one lines up with the last of these. */
const MAX_LIST_LEVELS = 10;
/** Stretches of text that one link is put on. Each repeats the address, which can be long. */
const MAX_LINK_STRETCHES = 10;
/** Elements open at once. What a tag costs the parser grows with them; real reports reach 22. */
const MAX_OPEN_ELEMENTS = 256;

const BLOCK_TAGS = new Set(
  'address article aside blockquote center dd div dl dt figcaption figure footer h1 h2 h3 h4 h5 h6 header hr main p pre section table tr'.split(
    ' ',
  ),
);
const BOLD_TAGS = new Set(['b', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'th']);
const ITALIC_TAGS = new Set(['em', 'i']);
/** Word and the editor write some of these with a namespace, as in `mce:style`. */
const DROPPED_TAG = /^(?:\w+:)?(?:script|style|xml)$/;

/** In escaped text, an escaped character, or one that means more before certain others. */
const ESCAPED_OR_OPENER = /\\.|[<&!]/gs;
/** What such a character opens in CommonMark: a tag, an address in brackets, an entity, an image. */
const OPENED =
  /<(?:[A-Za-z/!?]|[^\s<>@]*@[^\s<>]*>)|&(?:#[xX][\dA-Fa-f]{1,6}|#\d{1,7}|[A-Za-z][A-Za-z\d]{1,31});|!\[/y;
/** An ordered-list marker at the start of a line. */
const LIST_NUMBER = /^(\d{1,9})([.)])(?=\s|$)/;

/** What the report's HTML holds, in order, without the markup that isn't part of the report. */
type Part =
  | { type: 'open'; name: string; url: string | undefined; rowSpan: boolean }
  | { type: 'close'; name: string }
  | { type: 'text'; text: string }
  | Image;

interface Image {
  markdown: string;
  type: 'image';
}

/** A stretch of a paragraph with one format, a line break, or an image already in Markdown. */
type Run =
  | {
      type: 'text';
      bold: boolean;
      italic: boolean;
      link: Link | undefined;
      text: string;
      power?: boolean;
    }
  | { type: 'break'; cell?: boolean }
  | Image;

type TextRun = Extract<Run, { type: 'text' }>;
/** What a line holds, once the breaks have split a paragraph. */
type LineRun = Exclude<Run, { type: 'break' }>;

/** One `<a>`; runs of the same link share the object. */
interface Link {
  /** Stretches of text it has been put on. */
  stretches: number;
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
  let link: Link | undefined;
  const superscripts: number[] = [];
  let lastDigit = -1;

  const text = (value: string) => {
    if (superscripts.length && /\d/.test(value)) lastDigit = runs.length;
    runs.push({ type: 'text', text: value, bold: boldDepth > 0, italic: italicDepth > 0, link });
  };

  const closeSuperscript = () => {
    const start = superscripts.pop();
    if (start === undefined || lastDigit < start) return;
    const first = runs[start];
    if (first?.type === 'text') first.power = true;
  };

  const endLine = () => {
    while (superscripts.length) closeSuperscript();
    lastDigit = -1;
  };

  // Mask across the entire paragraph or table row before splitting it into lines or cells.
  const takeLines = () => {
    endLine();
    const lines = splitLines(maskRuns(runs)).map(renderLine);
    runs = [];
    return lines;
  };

  const append = (paragraph: string) => {
    const rest = ' '.repeat(lists.at(-1)?.indent ?? 0);
    blocks.push({
      isItem: marker !== undefined,
      text: (marker ?? rest) + paragraph.replaceAll('\n', `\n${rest}`),
    });
    marker = undefined;
  };
  const flush = () => {
    for (const paragraph of groupParagraphs(takeLines(), lists.length > 0)) append(paragraph);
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
    const parentIndent = lists[Math.min(lists.length, MAX_LIST_LEVELS) - 2]?.indent ?? 0;
    const bullet = list.next === undefined ? '- ' : `${list.next++}. `;
    list.indent = parentIndent + bullet.length;
    marker = ' '.repeat(parentIndent) + bullet;
  };
  const open = (name: string, url: string | undefined, inCell: boolean) => {
    if (isCellBreak(name) || name === 'th' || name === 'td') endLine();
    if (BOLD_TAGS.has(name)) boldDepth++;
    if (ITALIC_TAGS.has(name)) italicDepth++;
    if (name === 'sup') superscripts.push(runs.length);
    else if (inCell && isCellBreak(name)) text(' ');
    else if (BLOCK_TAGS.has(name)) endBlock();
    else if (name === 'br') runs.push({ type: 'break' });
    else if (name === 'ul') startList({ isImplied: false, next: undefined });
    else if (name === 'ol') startList({ isImplied: false, next: 1 });
    else if (name === 'li') startItem();
    else if (name === 'a') link = url === undefined ? undefined : { stretches: 0, url };
  };
  const close = (name: string, inCell: boolean) => {
    if (BOLD_TAGS.has(name)) boldDepth--;
    if (ITALIC_TAGS.has(name)) italicDepth--;
    if (name === 'sup') closeSuperscript();
    else if (inCell && isCellBreak(name)) text(' ');
    else if (BLOCK_TAGS.has(name)) endBlock();
    else if (name === 'ul' || name === 'ol') endList();
    else if (name === 'li') {
      if (lists.at(-1)?.isImplied) endList();
      else flush();
      marker = undefined;
    } else if (!inCell && (name === 'td' || name === 'th'))
      runs.push({ type: 'text', bold: false, italic: false, link: undefined, text: ' ' });
    else if (name === 'a') link = undefined;
  };

  const visit = (part: Part, inCell = false) => {
    if (part.type === 'open') open(part.name, part.url, inCell);
    else if (part.type === 'close') close(part.name, inCell);
    else if (part.type === 'image') runs.push(part);
    else text(part.text);
  };
  readTables(html, visit, (parts, rectangular) => {
    flush();
    const rows: string[][] = [];
    const widths: number[] = [];
    for (const part of parts) {
      if (part.type === 'open' && part.name === 'tr') {
        if (!widths.length) flush();
        widths.push(0);
      } else if (part.type === 'close' && part.name === 'tr') {
        widths.pop();
        if (!widths.length) rows.push(takeLines());
      } else if (
        widths.length &&
        part.type === 'open' &&
        (part.name === 'td' || part.name === 'th')
      ) {
        const width = widths.pop() ?? 0;
        if (width) runs.push({ type: 'break', cell: true });
        widths.push(width + 1);
      }
      visit(part, widths.length > 0);
    }
    if (rows.some((row) => row.some(Boolean))) {
      const lines = rows.map((row) => row.join(' | '));
      if (rectangular) {
        lines.splice(1, 0, rows[0]?.map(() => '---').join(' | ') ?? '');
        append(lines.map((line) => `| ${line} |`).join('\n'));
      } else append(lines.join('\\\n'));
    }
    flush();
  });
  flush();

  return blocks.reduce((markdown, block, index) => {
    const separator = block.isItem && blocks[index - 1]?.isItem ? '\n' : '\n\n';
    return index === 0 ? block.text : markdown + separator + block.text;
  }, '');
}

function isCellBreak(name: string): boolean {
  return BLOCK_TAGS.has(name) || name === 'br' || name === 'li' || name === 'ul' || name === 'ol';
}

interface Table {
  columns: number | undefined;
  end: number;
  rectangular: boolean;
  start: number;
  width: number;
}

/** The last row can change the first. Record nested spans once, then visit each part once. */
function readTables(
  html: string,
  visit: (part: Part) => void,
  table: (parts: Part[], rectangular: boolean) => void,
): void {
  const stack: Table[] = [];
  const parts: Part[] = [];
  const tables = new Map<number, Table>();
  readReport(html, (part) => {
    const current = stack.at(-1);
    if (part.type === 'open' && part.name === 'table') {
      if (current) current.rectangular = false;
      stack.push({ start: parts.length, end: 0, width: 0, columns: undefined, rectangular: true });
      parts.push(part);
      return;
    }
    if (!current) return visit(part);
    parts.push(part);
    if (part.type === 'open') {
      if (part.name === 'tr') current.width = 0;
      if (part.name === 'td' || part.name === 'th') {
        current.width++;
        if (part.rowSpan) current.rectangular = false;
      }
      if (part.name === 'ul' || part.name === 'ol' || part.name === 'li')
        current.rectangular = false;
    }
    if (part.type !== 'close') return;
    if (part.name === 'tr') {
      if (current.columns !== undefined && current.columns !== current.width)
        current.rectangular = false;
      current.columns = Math.max(current.columns ?? 0, current.width);
    }
    if (part.name !== 'table') return;
    stack.pop();
    current.end = parts.length;
    if ((current.columns ?? 0) > 1) tables.set(current.start, current);
    if (stack.length) return;
    for (let index = 0; index < parts.length; ) {
      const span = tables.get(index);
      if (span) {
        table(parts.slice(index, span.end), span.rectangular);
        index = span.end;
      } else {
        const item = parts[index++];
        if (item) visit(item);
      }
    }
    parts.length = 0;
    tables.clear();
  });
}

/** Whether {@link htmlToMarkdown} finds anything in the report. Reads only up to the first find. */
export function hasContent(html: string): boolean {
  let isFound = false;
  readReport(html, (part, stop) => {
    if (part.type !== 'image' && (part.type !== 'text' || part.text.trim() === '')) return;
    isFound = true;
    stop();
  });
  return isFound;
}

/** Gives `visit` each part of the report until it calls `stop`. */
function readReport(html: string, visit: (part: Part, stop: () => void) => void): void {
  /** Depth of the element whose content is being dropped. */
  let droppedAt: number | undefined;
  /** A photo-gallery link, which stands for the full-size image its thumbnail opens. */
  let gallery: { title: string; url: string } | undefined;
  const stop = () => parser.pause();

  const parser = new ShallowParser({
    onopentag(name, attributes) {
      parser.depth++;
      if (droppedAt !== undefined) return;
      if (isDropped(name, attributes)) {
        droppedAt = parser.depth;
        return;
      }
      if (name === 'img') {
        const url = gallery?.url ?? resolveUrl(attributes.src ?? '');
        const alt = maskContacts(attributes.alt || gallery?.title || '');
        gallery = undefined;
        if (url) visit({ type: 'image', markdown: markdownImage(alt, url) }, stop);
        return;
      }
      let url: string | undefined;
      if (name === 'a') {
        const original = resolveUrl(attributes.original ?? '');
        if (original) gallery = { title: attributes.title ?? '', url: original };
        else url = resolveUrl(attributes.href ?? '');
      }
      visit({ type: 'open', name, url, rowSpan: attributes.rowspan !== undefined }, stop);
    },
    ontext(text) {
      if (droppedAt === undefined) visit({ type: 'text', text }, stop);
    },
    onclosetag(name) {
      const place = parser.depth--;
      if (droppedAt !== undefined) {
        if (droppedAt === place) droppedAt = undefined;
        return;
      }
      if (name === 'a') gallery = undefined;
      visit({ type: 'close', name }, stop);
    },
  });
  parser.write(html);
  parser.end();
}

/**
 * Opens no element inside {@link MAX_OPEN_ELEMENTS} others. A tag there ends where it starts, so the
 * text after it stays and only its format is lost.
 */
class ShallowParser extends Parser {
  /** Elements open at the current place, counted by the handler. */
  depth = 0;
  /** Elements open around the start tag being read. */
  #around = 0;

  override onopentagname(start: number, end: number): void {
    this.#around = this.depth;
    super.onopentagname(start, end);
  }

  override onclosetag(start: number, end: number): void {
    this.#around = 0;
    super.onclosetag(start, end);
  }

  protected override isVoidElement(name: string): boolean {
    // The parser leaves out a form inside a form, and then asks about a tag without a name.
    if (this.#around < MAX_OPEN_ELEMENTS || name === '') return super.isVoidElement(name);
    // A dropped element must open even here, or what it holds would be read as text.
    return !DROPPED_TAG.test(name) || this.#around >= 2 * MAX_OPEN_ELEMENTS;
  }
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
  if (trimmed === '' || trimmed.startsWith('#')) return;
  const url = URL.parse(trimmed, BASE_URL);
  if (url?.protocol !== 'https:' && url?.protocol !== 'http:') return;
  return hasContacts(url.href) ? undefined : url.href.replaceAll('|', '%7C');
}

/** Paragraphs of one block. Blank lines split it, except in a list item. */
function groupParagraphs(lines: string[], isItem: boolean): string[] {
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
  let to = 0;
  /** Place in `contacts` of the first one that doesn't end before the current run. */
  let next = 0;
  return runs.flatMap((run): Run[] => {
    const from = to;
    to += run.type === 'text' ? run.text.length : 1;
    let contact = contacts[next];
    // A contact never ends in a break or an image, so one that reaches this far goes on after it.
    if (run.type === 'break' && run.cell) return [run];
    if (run.type !== 'text') return contact && contact.start < to ? [] : [run];
    let text = '';
    let position = from;
    while (contact && contact.start < to) {
      text += run.text.slice(position - from, Math.max(0, contact.start - from));
      if (contact.start >= from) text += contact.replacement;
      position = Math.min(to, contact.end);
      if (contact.end > to) break;
      contact = contacts[++next];
    }
    return [{ ...run, text: text + run.text.slice(position - from) }];
  });
}

function splitLines(runs: Run[]): LineRun[][] {
  const lines: LineRun[][] = [[]];
  for (const run of runs) {
    if (run.type === 'break') lines.push([]);
    else lines.at(-1)?.push(run);
  }
  return lines;
}

/** One line of Markdown. White space collapses across runs, as a browser shows it. */
function renderLine(runs: LineRun[]): string {
  const merged: LineRun[] = [];
  let previous: LineRun | undefined;
  for (const run of runs) {
    if (
      run.type === 'text' &&
      run.power &&
      previous?.type === 'text' &&
      /\d$/.test(previous.text) &&
      /^\S/.test(run.text)
    ) {
      if (hasSameFormat(previous, run)) run.text = `^${run.text}`;
      else merged.push({ type: 'text', text: '^', bold: false, italic: false, link: undefined });
    }
    previous = run;
    const last = merged.at(-1);
    if (run.type === 'text' && last?.type === 'text' && hasSameFormat(run, last))
      merged[merged.length - 1] = { ...last, text: last.text + run.text };
    else merged.push(run);
  }

  const pieces: string[] = [];
  let length = 0;
  /** The last character so far. Reading it off a growing string would copy the string each time. */
  let last = '';
  /** Where the text has a character that a later piece could give a meaning. */
  const openers: number[] = [];
  const write = (piece: string) => {
    pieces.push(piece);
    length += piece.length;
    last = piece.at(-1) ?? last;
  };
  for (const [index, run] of merged.entries()) {
    if (run.type === 'image') {
      write(run.markdown);
      continue;
    }
    const text = run.text.replace(/\s+/g, ' ');
    const core = text.trim();
    if (text.startsWith(' ') && last !== '' && last !== ' ') write(' ');
    if (core === '') continue;
    const next = merged[index + 1];
    const following = text.endsWith(' ') || next?.type !== 'text' ? ' ' : next.text.charAt(0);
    if (run.link && run.link.stretches++ < MAX_LINK_STRETCHES)
      write(markdownLink(core, run.link.url));
    else {
      const piece = renderText(run, core, last || ' ', following);
      for (const match of piece.matchAll(ESCAPED_OR_OPENER))
        if (match[0].length === 1) openers.push(length + match.index);
      write(piece);
    }
    if (text.endsWith(' ')) write(' ');
  }
  return escapeOpened(pieces.join('').trimEnd(), openers).replace(LIST_NUMBER, '$1\\$2');
}

function hasSameFormat(a: TextRun, b: TextRun): boolean {
  return (
    a.link === b.link && (a.link !== undefined || (a.bold === b.bold && a.italic === b.italic))
  );
}

/** `core` escaped and with its emphasis, given the characters it will sit between. */
function renderText(run: TextRun, core: string, before: string, after: string): string {
  const mark = (run.bold ? '**' : '') + (run.italic ? '*' : '');
  const text = escapeMarkdownInline(core);
  return mark && canEmphasize(core, before, after) ? mark + text + mark : text;
}

/**
 * Escapes each character at `openers` that opens something now that the line is whole. A run is
 * escaped by itself, so `<` at the end of one says nothing of the `b>` that starts the next.
 */
function escapeOpened(line: string, openers: number[]): string {
  let escaped = '';
  let from = 0;
  for (const at of openers) {
    OPENED.lastIndex = at;
    if (!OPENED.test(line)) continue;
    escaped += `${line.slice(from, at)}\\`;
    from = at;
  }
  return escaped + line.slice(from);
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
