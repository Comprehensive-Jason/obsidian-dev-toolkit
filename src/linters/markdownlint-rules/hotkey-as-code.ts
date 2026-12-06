/**
 * @file
 *
 * markdownlint rule: `hotkey-as-code`.
 *
 * A hotkey is ONE code span over the whole chord, `Ctrl + Shift + I`, never one span per key joined by a plain `+`,
 * such as `` `Ctrl` + `Shift` + `I` ``. The rule reports two or more code spans joined by `+` whose first key is a
 * modifier (`Ctrl`, `Cmd`, `Shift`, `Alt`, `Option`, `Mod`, `Meta`, `Win` and their long forms) and whose every other
 * key is a key name (a modifier, one character, a function key, a capitalized name of up to ten letters such as
 * `Enter` or `ArrowUp`, or a short upper-case name such as `ESC`), and fixes it to one span, keeping the text between
 * the spans as written. A `/` between spans is an alternative of one key: `` `Ctrl`/`Cmd` + `P` `` becomes
 * `` `Ctrl/Cmd + P` ``.
 *
 * Left alone, because neither is one chord written as several spans:
 *
 * - a chord joined to a plain word, `` `Alt` + click `` or `` `Ctrl` / `Cmd` + click ``: a key and a mouse action, so
 *   the whole run is skipped when a `+` or `/` follows its last span or precedes its first;
 * - code identifiers joined by `+` in prose, `` `loadPlugin` + `manifests` ``, whose first span is no modifier, or
 *   whose later spans are no key names.
 *
 * Only inline prose is read, through `getMarkdownInlineRanges`: never a heading, a block quote, a link, an HTML block
 * or code.
 */

import type { Rule } from 'markdownlint';

import type { MarkdownProseRange } from '../markdown-prose.ts';

import { getMarkdownInlineRanges } from '../markdown-prose.ts';

/**
 * The rule's name, as it is spelled in a `markdownlint-cli2` configuration.
 */
export const HOTKEY_AS_CODE_RULE_NAME = 'hotkey-as-code';

/**
 * The modifier keys, lower case. A chord's first key must be one of them.
 */
const MODIFIER_KEYS = new Set([
  'alt',
  'cmd',
  'command',
  'control',
  'ctrl',
  'meta',
  'mod',
  'opt',
  'option',
  'shift',
  'super',
  'win'
]);

/**
 * A key name other than a modifier: one non-space character, a function key, a capitalized name of up to ten letters
 * (`Enter`, `Backspace`, `ArrowUp`), or a short upper-case name (`ESC`, `DEL`).
 */
const KEY_NAME_REGEXP = /^(?:\S|F\d{1,2}|\p{Lu}[\p{L}\d]{1,9}|\p{Lu}{2,6})$/u;

/**
 * The text between two keys of a chord.
 */
const PLUS_GAP_REGEXP = /^[ \t]*\+[ \t]*$/;

/**
 * The text between two alternatives of one key.
 */
const SLASH_GAP_REGEXP = /^[ \t]*\/[ \t]*$/;

/**
 * Text that continues a run with something other than a code span: `+ click`, `/ Cmd`.
 */
const TRAILING_JOINER_REGEXP = /^[ \t]*[+/]/;

/**
 * Text that a run continues: `click +`, `Ctrl /`.
 */
const LEADING_JOINER_REGEXP = /[+/][ \t]*$/;

/**
 * A run of code spans joined by `+` or `/` gaps.
 */
interface SpanRun {
  /**
   * The column after the last span's closing backticks, 1-based.
   */
  readonly end: number;
  /**
   * Whether a `+` gap joins two of its spans.
   */
  readonly hasPlusGap: boolean;
  /**
   * The column of the first span's opening backticks, 1-based.
   */
  readonly start: number;
  /**
   * The span contents joined with the gaps between them, as written.
   */
  readonly text: string;
}

/**
 * A markdownlint rule requiring a hotkey chord in markdown to be one code span.
 */
export const hotkeyAsCodeRule: Rule = {
  description: 'Hotkey chord is split into one code span per key (write the whole chord as one code span)',
  function: (params, onError) => {
    const inlineRangesByLine = getMarkdownInlineRanges(params.parsers.micromark.tokens);

    for (const [lineNumber, inlineRanges] of inlineRangesByLine) {
      const line = String(params.lines[lineNumber - 1]);
      for (const run of getSpanRuns(line, inlineRanges.codeSpans)) {
        if (!isChord(line, run)) {
          continue;
        }

        const replacement = wrapInCodeSpan(run.text);
        const length = run.end - run.start;
        onError({
          detail: `Write ${replacement} as one code span`,
          fixInfo: {
            deleteCount: length,
            editColumn: run.start,
            insertText: replacement
          },
          lineNumber,
          range: [run.start, length]
        });
      }
    }
  },
  names: [HOTKEY_AS_CODE_RULE_NAME],
  parser: 'micromark',
  tags: ['code']
};

/**
 * Reads a code span's content: the text between its backtick runs, less the one space a padded span carries on each
 * side.
 *
 * @param codeSpan - The code span's text, backticks included.
 * @returns The content.
 */
function getCodeSpanContent(codeSpan: string): string {
  const fenceLength = codeSpan.length - codeSpan.replace(/^`+/, '').length;
  const inner = codeSpan.slice(fenceLength, codeSpan.length - fenceLength);
  return /^ (?=.*\S)(?<content>.*) $/.exec(inner)?.groups?.['content'] ?? inner;
}

/**
 * Groups a line's code spans into runs: spans joined to the next one by a `+` or a `/` gap share a run.
 *
 * @param line - The line.
 * @param codeSpans - The line's code spans.
 * @returns The runs, in order.
 */
function getSpanRuns(line: string, codeSpans: readonly MarkdownProseRange[]): SpanRun[] {
  const runs: SpanRun[] = [];
  let run: null | SpanRun = null;
  for (const range of [...codeSpans].sort((a, b) => a.start - b.start)) {
    const content = getCodeSpanContent(line.slice(range.start - 1, range.end - 1));
    if (run) {
      const gap = line.slice(run.end - 1, range.start - 1);
      const isPlusGap = PLUS_GAP_REGEXP.test(gap);
      if (isPlusGap || SLASH_GAP_REGEXP.test(gap)) {
        run = { end: range.end, hasPlusGap: run.hasPlusGap || isPlusGap, start: run.start, text: run.text + gap + content };
        continue;
      }
      runs.push(run);
    }
    run = { end: range.end, hasPlusGap: false, start: range.start, text: content };
  }
  if (run) {
    runs.push(run);
  }
  return runs;
}

/**
 * Tells whether a run of code spans is one hotkey chord written as several spans.
 *
 * @param line - The line.
 * @param run - The run.
 * @returns Whether the run is a chord the rule reports.
 */
function isChord(line: string, run: SpanRun): boolean {
  // A `+` gap means two spans or more.
  if (
    !run.hasPlusGap || TRAILING_JOINER_REGEXP.test(line.slice(run.end - 1)) || LEADING_JOINER_REGEXP.test(line.slice(0, run.start - 1))
  ) {
    return false;
  }

  const keys = run.text.split('+').map((key) => key.trim());
  return keys.every((key, index) => key.split('/').every((alternative) => isKey(alternative.trim(), index === 0)));
}

/**
 * Tells whether a text is a key of a chord.
 *
 * @param text - The text.
 * @param mustBeModifier - Whether the key opens the chord, so must be a modifier.
 * @returns Whether it is such a key.
 */
function isKey(text: string, mustBeModifier: boolean): boolean {
  return MODIFIER_KEYS.has(text.toLowerCase()) || (!mustBeModifier && KEY_NAME_REGEXP.test(text));
}

/**
 * Wraps a text in a code span, with a longer fence and padding when it holds a backtick.
 *
 * @param text - The text.
 * @returns The code span.
 */
function wrapInCodeSpan(text: string): string {
  if (!text.includes('`')) {
    return `\`${text}\``;
  }
  const longestRun = Math.max(...Array.from(text.matchAll(/`+/g), (match) => match[0].length));
  const fence = '`'.repeat(longestRun + 1);
  return `${fence} ${text} ${fence}`;
}
