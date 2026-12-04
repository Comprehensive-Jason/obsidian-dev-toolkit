/**
 * @file
 *
 * markdownlint rule: `command-name-as-code`.
 *
 * A command name in markdown is ONE code span over the whole name, exactly as the command palette shows it:
 * `` `Advanced Note Composer: Merge file` ``, `` `Toggle bold` ``. The rule reports, and fixes to that one span:
 *
 * 1. bold, italic or a quotation around the name, whatever code spans it holds: `` **`Plugin`: Command** ``,
 *    `` *`Plugin`: Command* ``, `"Plugin: Command"`, `**Toggle bold**`;
 * 2. a code span over one half only: `` `Plugin`: Command ``, `` Plugin: `Command` ``, `` `Plugin`: `Command` ``;
 * 3. the plain `Plugin: Command`;
 * 4. a core command with no plugin prefix written plainly in the middle of a sentence: `press Toggle bold`.
 *
 * What counts as a command name: a name the rule knows (`command-names.ts`: Obsidian's own commands, the project's
 * own, and the `additionalCommandNames` option, less `excludedCommandNames`), or a plugin name (`plugin-names.ts`, with
 * the same `additionalPluginNames` / `excludedPluginNames` options as `plugin-name-as-code`) followed by `: ` and a
 * capital letter. For shapes 2 and 3 the rule can tell where the command ends only from a known name or a closing code
 * span; a plugin-prefixed command it does not know is reported without a fix, naming the shape to write. A core
 * plugin's name such as `Search` or `Sync` is an ordinary word too, so behind one only a known command is reported.
 *
 * A known name with no prefix (shapes 1 and 4) is read as a command only on a line that says `command`, `palette` or
 * `hotkey`, or a verb that runs a command (`run`, `press`, `execute`, `invoke`, `trigger`): elsewhere `**New tab**` is
 * the menu item, a UI label. Shape 4 reads it only when the text before it on the line ends in a lower-case letter, a
 * digit or a comma and a space, because a sentence or a list item opening with `Open settings` is ordinary prose.
 *
 * `plugin-name-as-code` leaves alone a plugin name followed by `: ` and a capital or a backtick, which is this rule's
 * business: its fix would make the half-span of shape 2.
 *
 * The rule reads the same places `plugin-name-as-code` does (paragraphs, lists, tables, emphasis; never headings, block
 * quotes, links, HTML, code or math), plus the code spans between them.
 */

import type { Rule } from 'markdownlint';

import process from 'node:process';

import type {
  MarkdownInlineRanges,
  MarkdownProseRange
} from '../markdown-prose.ts';
import type { PluginNameRuleOptions } from '../plugin-names.ts';

import {
  COMMAND_PREFIX_SEPARATOR,
  getCommandNames
} from '../command-names.ts';
import { getMarkdownInlineRanges } from '../markdown-prose.ts';
import {
  escapeRegExp,
  getPluginNames
} from '../plugin-names.ts';

/**
 * The rule's name, as it is spelled in a `markdownlint-cli2` configuration.
 */
export const COMMAND_NAME_AS_CODE_RULE_NAME = 'command-name-as-code';

/**
 * A command name written in another shape than one code span.
 */
export interface CommandNameFinding {
  /**
   * The offset, exclusive, where the finding ends in the line.
   */
  readonly end: number;

  /**
   * The one code span to write instead, or `null` when the rule cannot tell where the command ends.
   */
  readonly fixedText: null | string;

  /**
   * The command name as far as the rule can tell: the whole name, or the plugin name alone.
   */
  readonly name: string;

  /**
   * The offset where the finding starts in the line.
   */
  readonly start: number;
}

/**
 * The names a line is checked against.
 */
export interface CommandNameLookup {
  /**
   * The known command names.
   */
  readonly commandNames: readonly string[];

  /**
   * The plugin names, whose `<name>: <Capital>` shape is a command name even when the command is unknown.
   */
  readonly pluginNames: readonly string[];
}

/**
 * Options of the `command-name-as-code` rule.
 */
export interface CommandNameRuleOptions extends PluginNameRuleOptions {
  /**
   * Command names to know on top of Obsidian's own and the project's own, exactly as the command palette shows them.
   */
  readonly additionalCommandNames?: readonly string[];

  /**
   * Command names to leave out, whichever source adds them.
   */
  readonly excludedCommandNames?: readonly string[];
}

/**
 * A wrapper around a command name: bold, italic or quotation marks.
 */
interface Wrapper {
  /**
   * The length of each of its two markers.
   */
  readonly markerLength: number;

  /**
   * The wrapped text, markers included.
   */
  readonly regExp: RegExp;
}

/**
 * The wrappers around a command name. Bold comes first, so its markers are taken before the italic patterns could read
 * one `*` of them.
 */
const WRAPPERS: readonly Wrapper[] = [
  { markerLength: '**'.length, regExp: /\*\*(?=\S)[^*_\n]+?(?<=\S)\*\*/g },
  { markerLength: '__'.length, regExp: /__(?=\S)[^*_\n]+?(?<=\S)__/g },
  { markerLength: 1, regExp: /(?<![*\w])\*(?=[^\s*])[^*\n]+?(?<=[^\s*])\*(?![*\w])/g },
  { markerLength: 1, regExp: /(?<![\w_])_(?=[^\s_])[^_\n]+?(?<=[^\s_])_(?![\w_])/g },
  { markerLength: 1, regExp: /"[^"\n]+"/g },
  { markerLength: 1, regExp: /“[^”\n]+”/g },
  { markerLength: 1, regExp: /(?<!\w)'[^'\n]+'(?!\w)/g },
  { markerLength: 1, regExp: /‘[^’\n]+’/g }
];

/**
 * Text before a plain core command name that puts the name in the middle of a sentence: a lower-case letter, a digit or
 * a comma, then spaces.
 */
const MID_SENTENCE_REGEXP = /[\p{Ll}\p{N},]\s+$/u;

/**
 * The opening of a command half after `Plugin: `: a capital letter.
 */
const CAPITAL_REGEXP = /^\p{Lu}/u;

/**
 * The opening of a command the rule does not know: a sentence-case first word, a capital then no other capital, as
 * Obsidian's guidelines write a command name. `LabelledLinksApi` after `` `More Events`: `` is an identifier.
 */
const SENTENCE_CASE_REGEXP = /^\p{Lu}[^\s\p{Lu}`]*(?:[\s`]|$)/u;

/**
 * The words that make a core command name with no prefix a command rather than a UI label of the same name, such as the
 * `New tab` menu item or the `Zoom in` button: `command`, `palette` or `hotkey`, or a verb that runs a command (`run`,
 * `press`, `execute`, `invoke`, `trigger`). `Click` is left out on purpose, since a UI label is what one clicks.
 */
const COMMAND_WORD_REGEXP = /\b(?:command|palette|hotkey)|\b(?:run|runs|running|ran|press|presses|pressed|pressing|execute|executes|executed|executing|invoke|invokes|invoked|invoking|trigger|triggers|triggered|triggering)\b/i;

/**
 * The end of the first word of a text: the first character that ends a word, or the end of the text.
 */
const WORD_END_REGEXP = /[\s`*_"”’'.,;:!?)]|$/u;

/**
 * Finds every command name of a line written in another shape than one code span.
 *
 * @param line - The line.
 * @param inlineRanges - The line's inline ranges.
 * @param lookup - The names to check against.
 * @returns The findings, in line order.
 */
export function findCommandNameFindings(line: string, inlineRanges: MarkdownInlineRanges, lookup: CommandNameLookup): CommandNameFinding[] {
  const context = createLineContext(line, inlineRanges, lookup);
  const findings: CommandNameFinding[] = [];
  findWrapped(context, findings);
  findPrefixed(context, findings);
  findUnprefixed(context, findings);
  return findings.sort((a, b) => a.start - b.start);
}

/**
 * A markdownlint rule requiring a command name in markdown to be one code span.
 */
export const commandNameAsCodeRule: Rule = {
  description: 'Command name is not one code span (write the whole name in one pair of backticks)',
  function: (params, onError) => {
    // The markdownlint engine hands an enabled rule its configuration object, or an empty one when the rule is merely `true`.
    const options = params.config as CommandNameRuleOptions;
    const cwd = process.cwd();
    const lookup: CommandNameLookup = {
      commandNames: getCommandNames({
        additionalCommandNames: options.additionalCommandNames,
        cwd,
        excludedCommandNames: options.excludedCommandNames
      }),
      pluginNames: getPluginNames({
        additionalPluginNames: options.additionalPluginNames,
        cwd,
        excludedPluginNames: options.excludedPluginNames
      })
    };

    for (const [lineNumber, inlineRanges] of getMarkdownInlineRanges(params.parsers.micromark.tokens)) {
      const line = String(params.lines[lineNumber - 1]);
      for (const finding of findCommandNameFindings(line, inlineRanges, lookup)) {
        const column = finding.start + 1;
        const length = finding.end - finding.start;
        onError({
          detail: finding.fixedText === null
            ? `Write the whole \`${finding.name}: <Command>\` command name as one code span`
            : `Write ${finding.fixedText} as one code span`,
          ...(finding.fixedText !== null && { fixInfo: { deleteCount: length, editColumn: column, insertText: finding.fixedText } }),
          lineNumber,
          range: [column, length]
        });
      }
    }
  },
  names: [COMMAND_NAME_AS_CODE_RULE_NAME],
  parser: 'micromark',
  tags: ['code']
};

/**
 * What the finders of one line share.
 */
interface LineContext {
  /**
   * The code spans, as 0-based offsets, end exclusive.
   */
  readonly codeSpans: readonly OffsetRange[];

  /**
   * The known command names.
   */
  readonly commandNames: ReadonlySet<string>;

  /**
   * The line.
   */
  readonly line: string;

  /**
   * Whether the line says `command` or a word of running one (`COMMAND_WORD_REGEXP`), without which a core command name
   * with no prefix is read as a UI label.
   */
  readonly mentionsCommand: boolean;

  /**
   * The plugin names.
   */
  readonly pluginNames: ReadonlySet<string>;

  /**
   * Every prefix a command name may carry, longest first.
   */
  readonly prefixes: readonly string[];

  /**
   * The inline ranges, as 0-based offsets, end exclusive.
   */
  readonly ranges: readonly OffsetRange[];

  /**
   * The ranges already reported.
   */
  readonly taken: OffsetRange[];

  /**
   * The known names with no prefix, longest first.
   */
  readonly unprefixedNames: readonly string[];
}

/**
 * A range of 0-based offsets, end exclusive.
 */
interface OffsetRange {
  /**
   * The end, exclusive.
   */
  readonly end: number;

  /**
   * The start.
   */
  readonly start: number;
}

/**
 * Reports a finding unless its range overlaps one already reported.
 *
 * @param context - The line context.
 * @param findings - The findings so far.
 * @param finding - The finding.
 */
function addFinding(context: LineContext, findings: CommandNameFinding[], finding: CommandNameFinding): void {
  if (context.taken.some((range) => finding.start < range.end && range.start < finding.end)) {
    return;
  }
  context.taken.push({ end: finding.end, start: finding.start });
  findings.push(finding);
}

/**
 * Builds the line context.
 *
 * @param line - The line.
 * @param inlineRanges - The line's inline ranges.
 * @param lookup - The names to check against.
 * @returns The context.
 */
function createLineContext(line: string, inlineRanges: MarkdownInlineRanges, lookup: CommandNameLookup): LineContext {
  const prefixes = new Set(lookup.pluginNames);
  const unprefixedNames: string[] = [];
  for (const name of lookup.commandNames) {
    const separatorIndex = name.indexOf(COMMAND_PREFIX_SEPARATOR);
    if (separatorIndex === -1) {
      unprefixedNames.push(name);
    } else {
      prefixes.add(name.slice(0, separatorIndex));
    }
  }

  return {
    codeSpans: inlineRanges.codeSpans.map((range) => toOffsetRange(range)),
    commandNames: new Set(lookup.commandNames),
    line,
    mentionsCommand: COMMAND_WORD_REGEXP.test(line),
    pluginNames: new Set(lookup.pluginNames),
    prefixes: [...prefixes].sort((a, b) => b.length - a.length),
    ranges: inlineRanges.ranges.map((range) => toOffsetRange(range)),
    taken: [],
    unprefixedNames: unprefixedNames.sort((a, b) => b.length - a.length)
  };
}

/**
 * Finds the plugin-prefixed command names that are neither wrapped nor one code span: shapes 2 and 3.
 *
 * @param context - The line context.
 * @param findings - The findings so far.
 */
function findPrefixed(context: LineContext, findings: CommandNameFinding[]): void {
  const { line } = context;
  for (const prefix of context.prefixes) {
    for (const match of line.matchAll(new RegExp(String.raw`(?<![\w./\\-])${escapeRegExp(prefix)}(?![\w-])`, 'g'))) {
      const prefixEnd = match.index + prefix.length;
      const prefixSpan = getCodeSpanAt(context, match.index);
      if (prefixSpan && (prefixSpan.start !== match.index - 1 || prefixSpan.end !== prefixEnd + 1)) {
        // The name is part of a longer code span: the correct one-span shape, or code.
        continue;
      }

      const start = prefixSpan?.start ?? match.index;
      const afterPrefix = prefixSpan?.end ?? prefixEnd;
      if (!line.startsWith(COMMAND_PREFIX_SEPARATOR, afterPrefix)) {
        continue;
      }

      const commandStart = afterPrefix + COMMAND_PREFIX_SEPARATOR.length;
      const finding = findPrefixedCommand(context, prefix, start, commandStart);
      if (finding && isInOneRange(context, finding.start, finding.end)) {
        addFinding(context, findings, finding);
      }
    }
  }
}

/**
 * Reads the command half after `Plugin: `.
 *
 * @param context - The line context.
 * @param prefix - The plugin name.
 * @param start - Where the finding starts: the plugin name, or the code span around it.
 * @param commandStart - Where the command half starts.
 * @returns The finding, or `null` when the text after the prefix is no command.
 */
function findPrefixedCommand(context: LineContext, prefix: string, start: number, commandStart: number): CommandNameFinding | null {
  const { line } = context;
  const isPluginName = context.pluginNames.has(prefix);
  const commandSpan = context.codeSpans.find((span) => span.start === commandStart);
  if (commandSpan) {
    const command = line.slice(commandSpan.start, commandSpan.end).replace(/^`+ ?/, '').replace(/ ?`+$/, '');
    const name = `${prefix}${COMMAND_PREFIX_SEPARATOR}${command}`;
    const isCommand = context.commandNames.has(name) || (isPluginName && SENTENCE_CASE_REGEXP.test(command));
    return isCommand ? { end: commandSpan.end, fixedText: `\`${name}\``, name, start } : null;
  }

  if (getCodeSpanAt(context, commandStart) || !CAPITAL_REGEXP.test(line.slice(commandStart))) {
    return null;
  }

  const knownName = [...context.commandNames]
    .filter((name) => name.startsWith(`${prefix}${COMMAND_PREFIX_SEPARATOR}`))
    .map((name) => ({ command: name.slice(prefix.length + COMMAND_PREFIX_SEPARATOR.length), name }))
    .filter(({ command }) => line.startsWith(command, commandStart) && isNameBoundary(line, commandStart + command.length))
    .sort((a, b) => b.command.length - a.command.length)[0];
  if (knownName) {
    return { end: commandStart + knownName.command.length, fixedText: `\`${knownName.name}\``, name: knownName.name, start };
  }

  if (!isPluginName || !SENTENCE_CASE_REGEXP.test(line.slice(commandStart))) {
    return null;
  }

  return { end: commandStart + line.slice(commandStart).search(WORD_END_REGEXP), fixedText: null, name: prefix, start };
}

/**
 * Finds the known command names with no prefix written plainly in the middle of a sentence: shape 4.
 *
 * @param context - The line context.
 * @param findings - The findings so far.
 */
function findUnprefixed(context: LineContext, findings: CommandNameFinding[]): void {
  const { line } = context;
  if (!context.mentionsCommand) {
    return;
  }

  for (const name of context.unprefixedNames) {
    for (const match of line.matchAll(new RegExp(`(?<![\\w\`])${escapeRegExp(name)}(?![\\w\`])`, 'g'))) {
      const end = match.index + name.length;
      if (
        getCodeSpanAt(context, match.index) || !isInOneRange(context, match.index, end) || !MID_SENTENCE_REGEXP.test(line.slice(0, match.index))
        || line.startsWith(COMMAND_PREFIX_SEPARATOR, end)
      ) {
        continue;
      }
      addFinding(context, findings, { end, fixedText: `\`${name}\``, name, start: match.index });
    }
  }
}

/**
 * Finds the command names in bold, italic or quotation marks: shape 1, and the wrapped forms of shapes 3 and 4.
 *
 * @param context - The line context.
 * @param findings - The findings so far.
 */
function findWrapped(context: LineContext, findings: CommandNameFinding[]): void {
  for (const { markerLength, regExp } of WRAPPERS) {
    for (const match of context.line.matchAll(regExp)) {
      const start = match.index;
      const end = start + match[0].length;
      if (getCodeSpanAt(context, start) || getCodeSpanAt(context, end - 1) || !isInOneRange(context, start, end)) {
        continue;
      }

      const name = match[0].slice(markerLength, -markerLength).replaceAll('`', '');
      if (isCommandName(context, name)) {
        addFinding(context, findings, { end, fixedText: `\`${name}\``, name, start });
      }
    }
  }
}

/**
 * Finds the code span holding an offset.
 *
 * @param context - The line context.
 * @param offset - The offset.
 * @returns The code span, or `null` when the offset is outside every one.
 */
function getCodeSpanAt(context: LineContext, offset: number): null | OffsetRange {
  return context.codeSpans.find((span) => span.start <= offset && offset < span.end) ?? null;
}

/**
 * Tells whether a text is a command name: a known one, or a plugin name followed by `: ` and a capital.
 *
 * @param context - The line context.
 * @param text - The text.
 * @returns Whether it is.
 */
function isCommandName(context: LineContext, text: string): boolean {
  if (context.commandNames.has(text)) {
    return text.includes(COMMAND_PREFIX_SEPARATOR) || context.mentionsCommand;
  }

  for (const pluginName of context.pluginNames) {
    const prefix = `${pluginName}${COMMAND_PREFIX_SEPARATOR}`;
    if (text.startsWith(prefix) && SENTENCE_CASE_REGEXP.test(text.slice(prefix.length))) {
      return true;
    }
  }
  return false;
}

/**
 * Tells whether a range of offsets lies inside one inline range of the line.
 *
 * @param context - The line context.
 * @param start - The start.
 * @param end - The end, exclusive.
 * @returns Whether it does.
 */
function isInOneRange(context: LineContext, start: number, end: number): boolean {
  return context.ranges.some((range) => range.start <= start && end <= range.end);
}

/**
 * Tells whether a known name may end at an offset: the line ends there, or the next character continues no word or
 * code span.
 *
 * @param line - The line.
 * @param offset - The offset.
 * @returns Whether it may.
 */
function isNameBoundary(line: string, offset: number): boolean {
  return !/^[\w`]/.test(line.slice(offset));
}

/**
 * Converts a 1-based column range to 0-based offsets.
 *
 * @param range - The column range.
 * @returns The offset range.
 */
function toOffsetRange(range: MarkdownProseRange): OffsetRange {
  return { end: range.end - 1, start: range.start - 1 };
}
