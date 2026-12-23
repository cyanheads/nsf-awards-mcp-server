/**
 * @fileoverview Reads text that NSF passes on as HTML. Entities become the characters they name, and
 * a publication title loses the tags its publisher gave it, along with the spaces NSF put around
 * them. Text that isn't markup is never lost.
 * @module services/nsf/plain-text
 */

import { decodeHTMLStrict } from 'entities';

/**
 * Elements found in NSF's titles. A name outside this list stays, because titles also hold
 * `0.2<z<1.2` and `<RHO>`.
 */
const TAG_NAMES =
  'b br em i italic math mi mmultiscripts mn mo mover mprescripts mrow mspace msqrt mstyle msub msubsup msup mtext none p scp span strong sub sup tt'.split(
    ' ',
  );
/** Names that are also a letter in a comparison, as in `a<b>c`. */
const LETTER_NAMES = new Set(['b', 'i', 'p']);
/** Elements that hold nothing, so one without a slash isn't open either. */
const EMPTY_NAMES = new Set(['br', 'mprescripts', 'mspace', 'none']);
/** MathML elements that hold text. Between any others, white space is only layout. */
const TOKEN_NAMES = new Set(['mi', 'mn', 'mo', 'mtext']);

const TAG = new RegExp(`<\\s?(/?)(${TAG_NAMES.join('|')})(?:\\s[^<>]*|/)?>`, 'gi');
const LINE_BREAK = /<\s?\/?br(?:\s[^<>]*|\/)?>/gi;

/** NSF keeps 255 characters of a title and drops the spaces that end them. */
const CUT_LENGTH = 250;

/** Text whose gap before a tag closes: an opening bracket, or a hyphen or slash that ends a word. */
const OPENS_NEXT = /(?:[([{]|\S[-/\u2010-\u2015\u2212\u00b7])$/;
/** Text whose gap after a tag closes: punctuation, or a hyphen, slash, or plus before a word. */
const CLOSES_LAST = /^(?:[)\]},.;:?!\u00b7]|[-/+\u2010-\u2015\u2212](?=\S))/;
/** A hyphen or slash with nothing else beside it. */
const LONE_JOINER = /^[-/]\s*$/;

/** Text that a script after it doesn't belong to. */
const ENDS_BEFORE_SCRIPT = /[([{,;:]$|\S[-/]$/;
/** Before a superscript that is no mass number: a power of ten, or an orbital, as in `sp3`. */
const TAKES_POWER = /(?:sp|10|(?:^|[^\p{L}])[spdf])$/u;
const CHEMICAL_SYMBOL = /^[A-Z][a-z]?(?!\p{Ll})/u;

/** After a script, `O` or `OH`. */
const OXYGEN = /^OH?(?![\p{L}\d])/u;
/** After a script, symbols up to a closing bracket. */
const REST_OF_GROUP = /^(?:[A-Z][a-z]?){1,3}[)\]]/;
const ONLY_SYMBOLS = /^(?:[A-Z][a-z]?|[()[\]\u00b7])+\s*$/;
/** Longer than any run of symbols between two scripts. */
const MAX_SYMBOLS = 40;

/** Characters of the text so far that the rules above look back on. */
const TAIL_LENGTH = 12;

type Part = { type: 'text'; text: string } | { type: 'close' | 'empty' | 'open'; name: string };

/** An open script or MathML element. Its text joins the text around it when it closes. */
interface Frame {
  /** The end of the text in front of it. */
  before: string;
  /** Elements in it so far. In MathML their order says which one is a superscript. */
  children: number;
  hasDigit: boolean;
  /** Whether it is a superscript directly after a digit. */
  isPower: boolean;
  name: string;
  /** Set by `<mprescripts/>`: the base and its scripts, which the rest of the text goes before. */
  rear?: { tail: string; text: string };
  /** Whether it is a script that belongs to the word after it. */
  startsWord: boolean;
  text: string;
}

const isScript = (name: string) => name === 'sub' || name === 'sup';
/** Every name in the list that starts with `m` is MathML. */
const isMathMl = (name: string) => name.startsWith('m') || name === 'none';

/**
 * Decodes twice, because NSF escapes some text once more: `&amp;#8211;` is a dash. Only an entity
 * that ends in `;` counts, so `AT&T` and `&copy 2020` stay.
 */
export function decodeEntities(raw: string): string {
  return decodeHTMLStrict(decodeHTMLStrict(raw));
}

/** An abstract with its entities decoded and each `<br>` as a line break. Other tags stay. */
export function plainAbstract(raw: string): string {
  return decodeHTMLStrict(decodeHTMLStrict(raw).replace(LINE_BREAK, '\n'));
}

/**
 * A publication's title, authors, or journal as one line without markup. Tags are looked for between
 * the two decodings, so a title about HTML, sent as `The &amp;lt;sub&amp;gt; element`, keeps its
 * words.
 */
export function plainTitle(raw: string): string {
  // Of the text as sent, which decoding can only shorten.
  const isCut = raw.trim().length >= CUT_LENGTH;
  const { endsInMarkup, parts } = splitTitle(decodeHTMLStrict(raw).trim(), isCut);
  const title = decodeHTMLStrict(joinParts(parts)).replace(/\s+/g, ' ').trim();
  return endsInMarkup ? `${title}…` : title;
}

/** Text and tags in order, and whether NSF's cut fell inside markup, so that more is missing. */
function splitTitle(text: string, isCut: boolean): { endsInMarkup: boolean; parts: Part[] } {
  const whole = isCut ? withoutUnfinishedTag(text) : text;
  const unclosed = new Map<string, number>();
  const tags = Array.from(whole.matchAll(TAG), (match) => {
    const name = (match[2] ?? '').toLowerCase();
    const isEmpty = EMPTY_NAMES.has(name) || match[0].endsWith('/>');
    const type = match[1] ? 'close' : isEmpty ? 'empty' : 'open';
    if (type !== 'empty')
      unclosed.set(name, (unclosed.get(name) ?? 0) + (type === 'open' ? 1 : -1));
    return { end: match.index + match[0].length, name, start: match.index, type } as const;
  });

  const parts: Part[] = [];
  let from = 0;
  for (const { end, name, start, type } of tags) {
    if (LETTER_NAMES.has(name) && !isCut && unclosed.get(name)) continue;
    if (start > from) parts.push({ type: 'text', text: whole.slice(from, start) });
    parts.push({ type, name });
    from = end;
  }
  if (from < whole.length) parts.push({ type: 'text', text: whole.slice(from) });
  const isLeftOpen = [...unclosed.values()].some((count) => count > 0);
  return { endsInMarkup: isCut && (whole.length < text.length || isLeftOpen), parts };
}

/** Drops a tag that the cut left unfinished, such as `<`, `</mmul`, or `<mi mathvar`. */
function withoutUnfinishedTag(text: string): string {
  const start = text.lastIndexOf('<');
  if (start < 0 || text.includes('>', start)) return text;
  const [, letters = '', rest = ''] = /^<\/?([a-z]*)(.*)$/is.exec(text.slice(start)) ?? [];
  const name = letters.toLowerCase();
  const isTag =
    rest === ''
      ? TAG_NAMES.some((known) => known.startsWith(name))
      : /^[\s/]/.test(rest) &&
        TAG_NAMES.includes(name) &&
        // `for a<b and n=3` is text.
        (!LETTER_NAMES.has(name) || /^\s+[\w:-]+\s*=/.test(rest));
  return isTag ? text.slice(0, start) : text;
}

/**
 * The text of a title without its tags. NSF puts one space on each side of a tag, whether or not the
 * publisher had one, so what stands on each side of a gap decides whether it stays.
 */
function joinParts(parts: Part[]): string {
  const root = newFrame('');
  const frames = [root];
  const top = () => frames.at(-1) ?? root;
  /** Open frames by name, so that a stray closing tag closes nothing. */
  const open = new Map<string, number>();
  /** The last characters so far. Reading them off the growing text would copy it at each tag. */
  let tail = '';
  /** Spaces since the last text. */
  let gap = 0;
  /** Whether the text after a closing tag joins it without a space. */
  let joins = false;

  const append = (text: string) => {
    const frame = top();
    frame.text += text;
    frame.hasDigit ||= /\d/.test(text);
    tail = (tail + text.slice(-TAIL_LENGTH)).slice(-TAIL_LENGTH);
  };
  const fillGap = () => {
    if (gap > 0 && tail !== '') append(' ');
    gap = 0;
  };
  const write = (text: string) => {
    const core = text.trim();
    if (core === '' && isMathMl(top().name) && !TOKEN_NAMES.has(top().name)) return;
    if (!joins) gap += text.length - text.trimStart().length;
    joins = false;
    if (core === '') return;
    fillGap();
    append(core);
    gap = text.length - text.trimEnd().length;
  };

  const openFrame = (name: string, traits: Partial<Pick<Frame, 'isPower' | 'startsWord'>>) => {
    fillGap();
    frames.push({ ...newFrame(name), ...traits, before: tail });
    open.set(name, (open.get(name) ?? 0) + 1);
  };
  /** Joins the innermost frame to the one around it. */
  const closeFrame = (): Frame => {
    const frame = frames.pop() ?? root;
    const { hasDigit, isPower, name, rear, text } = frame;
    open.set(name, (open.get(name) ?? 0) - 1);
    // Without a mark, 10 to the 19th would read as 1019.
    top().text += (isPower && hasDigit ? '^' : '') + text + (rear?.text ?? '');
    top().hasDigit ||= hasDigit;
    if (rear?.text) tail = rear.tail;
    return frame;
  };

  const openElement = (name: string, index: number) => {
    if ((name === 'math' || !isMathMl(name)) && gap === 1 && OPENS_NEXT.test(tail)) gap = 0;
    const isAfterDigit = () => gap === 0 && /\d$/.test(tail);
    if (isMathMl(name)) {
      top().children++;
      openFrame(name, { isPower: isAfterDigit() && endsInSuperscript(top()) });
    } else if (isScript(name)) {
      const startsWord =
        tail === '' ||
        // NSF lost the letter that the script belongs to.
        gap > 1 ||
        ENDS_BEFORE_SCRIPT.test(tail) ||
        (name === 'sup' && !TAKES_POWER.test(tail) && isMassNumber(parts, index));
      if (!startsWord) gap = 0;
      openFrame(name, { isPower: name === 'sup' && isAfterDigit(), startsWord });
    }
  };

  const closeElement = (name: string, index: number) => {
    let closed: Frame | undefined;
    while (open.get(name) && closed?.name !== name) closed = closeFrame();
    const [next, after] = parts.slice(index + 1, index + 3);
    if (next?.type !== 'text') return;
    const rest = next.text.trimStart();
    joins =
      CLOSES_LAST.test(rest) ||
      (LONE_JOINER.test(rest) && after?.type === 'open') ||
      (closed !== undefined && isScript(name) && joinsScript(closed, rest, after));
  };

  const addEmpty = (name: string) => {
    if (name === 'br' || name === 'mspace') gap++;
    const frame = top();
    if (name === 'mprescripts' && frame.name === 'mmultiscripts' && !frame.rear) {
      frame.rear = { tail, text: frame.text };
      tail = frame.before;
      frame.text = '';
      // The scripts are counted as they are after the base.
      frame.children = 1;
    } else if (isMathMl(name)) frame.children++;
  };

  for (const [index, part] of parts.entries()) {
    if (part.type === 'text') write(part.text);
    else if (part.type === 'open') openElement(part.name, index);
    else if (part.type === 'close') closeElement(part.name, index);
    else addEmpty(part.name);
  }
  while (frames.length > 1) closeFrame();
  return root.text;
}

function newFrame(name: string): Frame {
  return {
    before: '',
    children: 0,
    hasDigit: false,
    isPower: false,
    name,
    startsWord: false,
    text: '',
  };
}

/** Whether the last element in a MathML frame is a superscript. */
function endsInSuperscript({ children, name }: Frame): boolean {
  if (name === 'msup') return children === 2;
  if (name === 'msubsup') return children === 3;
  // A base, then pairs of a subscript and a superscript.
  return name === 'mmultiscripts' && children > 1 && children % 2 === 1;
}

/** Whether the superscript at `index` is the mass number of the chemical symbol after it. */
function isMassNumber(parts: Part[], index: number): boolean {
  const [digits, end] = parts.slice(index + 1, index + 3);
  if (digits?.type !== 'text' || !/^\s*\d{1,3}\s*$/.test(digits.text)) return false;
  if (end?.type !== 'close' || !isScript(end.name)) return false;
  for (let place = index + 3; place < parts.length; place++) {
    const part = parts[place];
    if (part?.type === 'text' && part.text.trim() !== '')
      return CHEMICAL_SYMBOL.test(part.text.trimStart());
  }
  return false;
}

/** Whether `rest`, the text after a script, belongs to the same word or formula. */
function joinsScript(script: Frame, rest: string, after: Part | undefined): boolean {
  if (script.startsWord && /^[\p{L}\d(]/u.test(rest)) return true;
  // What follows a power is the next word.
  if (script.isPower && script.hasDigit) return false;
  if (OXYGEN.test(rest) || REST_OF_GROUP.test(rest)) return true;
  const isLastBeforeScript = after === undefined || (after.type === 'open' && isScript(after.name));
  return isLastBeforeScript && rest.length < MAX_SYMBOLS && ONLY_SYMBOLS.test(rest);
}
