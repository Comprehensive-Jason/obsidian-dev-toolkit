/**
 * @file
 * Shared parser-based prose ranges for the Markdown name rules.
 */

import type { MicromarkToken } from 'markdownlint';

/**
A column range of one line, 1-based, end exclusive.
 */
export interface MarkdownProseRange {
  /**
  The end column, exclusive.
   */
  readonly end: number;
  /**
  The first column.
   */
  readonly start: number;
}
/**
 * The token types whose whole subtree is skipped.
 */
const EXCLUDED_TOKEN_TYPES = new Set([
  'atxHeading',
  'blockQuote',
  'codeFenced',
  'codeIndented',
  'codeText',
  'definition',
  'htmlFlow',
  'image',
  'link',
  'setextHeading'
]);

/**
 * The token types whose whole subtree is skipped by {@link getMarkdownInlineRanges} on top of
 * {@link EXCLUDED_TOKEN_TYPES}, less `codeText`: those whose leaves are not `data`, so the prose walk never reaches
 * them, but the inline walk, which reads every leaf, would.
 */
const INLINE_EXCLUDED_TOKEN_TYPES = new Set([
  'autolink',
  'htmlText',
  'literalAutolink',
  'mathFlow',
  'mathText'
]);

/**
 * The prefix of the token types markdownlint appends for a shortcut, collapsed or full reference with no definition.
 * They repeat text the tree already holds, so reading them would report a name twice.
 */
const UNDEFINED_REFERENCE_TOKEN_TYPE_PREFIX = 'undefinedReference';

/**
 * The inline ranges of one line: the prose with its code spans and emphasis markers, and the code spans alone.
 */
export interface MarkdownInlineRanges {
  /**
   * The code spans of the line, backticks included.
   */
  readonly codeSpans: MarkdownProseRange[];
  /**
   * The merged ranges of prose text, code spans and emphasis markers.
   */
  readonly ranges: MarkdownProseRange[];
}

/**
 * Collects, line by line, the inline ranges where prose may write a name as text, as a code span or with emphasis:
 * the same places {@link getMarkdownProseRanges} reads, plus the code spans and emphasis markers between them.
 *
 * @param tokens - The Markdown parser's tokens.
 * @returns The inline ranges keyed by line number.
 */
export function getMarkdownInlineRanges(tokens: readonly MicromarkToken[]): Map<number, MarkdownInlineRanges> {
  const ranges = new Map<number, MarkdownProseRange[]>();
  const codeSpans = new Map<number, MarkdownProseRange[]>();
  collectInlineRanges(tokens, ranges, codeSpans);
  return new Map(Array.from(ranges, ([line, columns]) => [line, { codeSpans: codeSpans.get(line) ?? [], ranges: mergeRanges(columns) }]));
}

/**
 * Collects merged ranges of prose data, excluding headings, quotations, HTML, definitions and links.
 *
 * @param tokens - The Markdown parser's tokens.
 * @returns Prose ranges keyed by line number.
 */
export function getMarkdownProseRanges(tokens: readonly MicromarkToken[]): Map<number, MarkdownProseRange[]> {
  const ranges = new Map<number, MarkdownProseRange[]>();
  collectProseRanges(tokens, ranges);
  return new Map(Array.from(ranges, ([line, columns]) => [line, mergeRanges(columns)]));
}
/**
 * Adds a range to a line's list.
 *
 * @param rangesByLine - The ranges, keyed by line number.
 * @param token - The token whose range to add.
 */
function addRange(rangesByLine: Map<number, MarkdownProseRange[]>, token: MicromarkToken): void {
  const ranges = rangesByLine.get(token.startLine) ?? [];
  ranges.push({ end: token.endColumn, start: token.startColumn });
  rangesByLine.set(token.startLine, ranges);
}

/**
 * Collects the column ranges of the one-line leaf tokens and code spans, line by line, skipping the excluded subtrees.
 *
 * @param tokens - The tokens to walk.
 * @param rangesByLine - The inline ranges collected so far, keyed by line number.
 * @param codeSpansByLine - The code spans collected so far, keyed by line number.
 */
function collectInlineRanges(
  tokens: readonly MicromarkToken[],
  rangesByLine: Map<number, MarkdownProseRange[]>,
  codeSpansByLine: Map<number, MarkdownProseRange[]>
): void {
  for (const token of tokens) {
    const isCodeSpan = token.type === 'codeText';
    if (
      !isCodeSpan && (EXCLUDED_TOKEN_TYPES.has(token.type) || INLINE_EXCLUDED_TOKEN_TYPES.has(token.type)
        || token.type.startsWith(UNDEFINED_REFERENCE_TOKEN_TYPE_PREFIX))
    ) {
      continue;
    }

    if (isCodeSpan || token.children.length === 0) {
      if (token.startLine === token.endLine) {
        addRange(rangesByLine, token);
        if (isCodeSpan) {
          addRange(codeSpansByLine, token);
        }
      }
      continue;
    }

    collectInlineRanges(token.children, rangesByLine, codeSpansByLine);
  }
}

/**
 * Collects the column ranges of the prose `data` tokens, line by line, skipping the excluded subtrees.
 *
 * @param tokens - The tokens to walk.
 * @param proseRangesByLine - The ranges collected so far, keyed by line number.
 */
function collectProseRanges(tokens: readonly MicromarkToken[], proseRangesByLine: Map<number, MarkdownProseRange[]>): void {
  for (const token of tokens) {
    if (EXCLUDED_TOKEN_TYPES.has(token.type) || token.type.startsWith(UNDEFINED_REFERENCE_TOKEN_TYPE_PREFIX)) {
      continue;
    }

    if (token.type === 'data') {
      const ranges = proseRangesByLine.get(token.startLine) ?? [];
      ranges.push({ end: token.endColumn, start: token.startColumn });
      proseRangesByLine.set(token.startLine, ranges);
      continue;
    }

    collectProseRanges(token.children, proseRangesByLine);
  }
}

/**
 * Merges ranges that touch or overlap, so a name micromark splits across adjacent `data` tokens is still inside one.
 *
 * @param ranges - The ranges of one line.
 * @returns The merged ranges.
 */
function mergeRanges(ranges: readonly MarkdownProseRange[]): MarkdownProseRange[] {
  const merged: MarkdownProseRange[] = [];
  for (const range of [...ranges].sort((a, b) => a.start - b.start)) {
    const last = merged.at(-1);
    if (last && range.start <= last.end) {
      merged[merged.length - 1] = { end: Math.max(last.end, range.end), start: last.start };
    } else {
      merged.push(range);
    }
  }
  return merged;
}
