import type {
  LintError,
  Rule
} from 'markdownlint';

import { applyFixes } from 'markdownlint';
import { lint } from 'markdownlint/promise';
import {
  describe,
  expect,
  it
} from 'vitest';

import {
  COMMAND_NAME_AS_CODE_RULE_NAME,
  commandNameAsCodeRule
} from './command-name-as-code.ts';
import {
  PLUGIN_NAME_AS_CODE_RULE_NAME,
  pluginNameAsCodeRule
} from './plugin-name-as-code.ts';

const KNOWN = { additionalCommandNames: ['Dataview: Rebuild index'] };

async function fixMarkdown(markdown: string, ruleConfig: unknown = true): Promise<string> {
  return applyFixes(markdown, await lintMarkdown(markdown, ruleConfig));
}

async function fixWithBothRules(markdown: string): Promise<string> {
  const errors = await lintWith(markdown, [commandNameAsCodeRule, pluginNameAsCodeRule], {
    [COMMAND_NAME_AS_CODE_RULE_NAME]: KNOWN,
    [PLUGIN_NAME_AS_CODE_RULE_NAME]: true
  });
  return applyFixes(markdown, errors);
}

async function lintMarkdown(markdown: string, ruleConfig: unknown = true): Promise<LintError[]> {
  return lintWith(markdown, [commandNameAsCodeRule], { [COMMAND_NAME_AS_CODE_RULE_NAME]: ruleConfig });
}

async function lintWith(markdown: string, customRules: Rule[], config: Record<string, unknown>): Promise<LintError[]> {
  const results = await lint({
    config: { default: false, ...config },
    customRules,
    strings: { content: markdown }
  });
  return results['content'] ?? [];
}

describe('command-name-as-code', () => {
  it('should report a command name with its position and the span to write', async () => {
    const errors = await lintMarkdown('Run the **Toggle bold** command.\n');
    expect(errors.map((error) => [error.lineNumber, error.errorRange, error.errorDetail])).toEqual([[1, [9, 15], 'Write `Toggle bold` as one code span']]);
  });

  it.each([
    ['bold around a code span over the plugin name', 'Run **`Dataview`: Index** now.\n', 'Run `Dataview: Index` now.\n'],
    ['italic around a code span over the plugin name', 'Run *`Dataview`: Index* now.\n', 'Run `Dataview: Index` now.\n'],
    ['underscore italic around a code span over the plugin name', 'Run _`Dataview`: Index_ now.\n', 'Run `Dataview: Index` now.\n'],
    ['bold around the one code span', 'Run **`Dataview: Index`** now.\n', 'Run `Dataview: Index` now.\n'],
    ['a code span over the command half', 'Run Dataview: `Index` now.\n', 'Run `Dataview: Index` now.\n'],
    ['a code span over each half', 'Run `Dataview`: `Index` now.\n', 'Run `Dataview: Index` now.\n'],
    ['a code span over the plugin name before a known command', 'Run `Dataview`: Rebuild index now.\n', 'Run `Dataview: Rebuild index` now.\n'],
    ['double quotes', 'Run "Dataview: Index" now.\n', 'Run `Dataview: Index` now.\n'],
    ['single quotes', 'Run \'Dataview: Index\' now.\n', 'Run `Dataview: Index` now.\n'],
    ['typographic quotes', 'Run “Dataview: Index” and ‘Dataview: Rebuild index’.\n', 'Run `Dataview: Index` and `Dataview: Rebuild index`.\n'],
    ['plain text of a known command', 'Run Dataview: Rebuild index now.\n', 'Run `Dataview: Rebuild index` now.\n'],
    ['bold plain text', 'Run **Dataview: Index** now.\n', 'Run `Dataview: Index` now.\n'],
    ['italic plain text', 'Run *Dataview: Index* now.\n', 'Run `Dataview: Index` now.\n'],
    ['a bold core command', 'Run the **Toggle bold** command.\n', 'Run the `Toggle bold` command.\n'],
    ['an italic core command', 'Run the *Toggle bold* command.\n', 'Run the `Toggle bold` command.\n'],
    ['a quoted core command', 'Run the "Toggle bold" command.\n', 'Run the `Toggle bold` command.\n'],
    ['a plain core command mid-sentence', 'Then run the Toggle bold command, then save.\n', 'Then run the `Toggle bold` command, then save.\n'],
    ['a bold core command after a verb that runs it', 'Run **Toggle bold** now.\n', 'Run `Toggle bold` now.\n'],
    ['a plain core command after a verb that runs it', 'In the editor, press Toggle bold to start.\n', 'In the editor, press `Toggle bold` to start.\n'],
    ['a core command on a line naming the palette', 'Open the palette and pick **Toggle bold**.\n', 'Open the palette and pick `Toggle bold`.\n'],
    ['a plain core plugin command', 'Run Daily notes: Open today\'s daily note now.\n', 'Run `Daily notes: Open today\'s daily note` now.\n'],
    ['a half-coded core plugin command', 'Run `Daily notes`: Open today\'s daily note now.\n', 'Run `Daily notes: Open today\'s daily note` now.\n'],
    ['a name in a list item and a table cell', '- Run the **Toggle bold** command\n\n| a |\n| - |\n| The "Toggle italic" command |\n', '- Run the `Toggle bold` command\n\n| a |\n| - |\n| The `Toggle italic` command |\n']
  ])('should fix %s', async (_label, markdown, expected) => {
    expect(await fixMarkdown(markdown, KNOWN)).toBe(expected);
  });

  it.each([
    ['a code span over the plugin name', 'Run `Dataview`: Index now.\n', [1, [5, 17]]],
    ['plain text', 'Run Dataview: Index now.\n', [1, [5, 15]]]
  ])('should report an unknown command after %s without a fix', async (_label, markdown, position) => {
    const errors = await lintMarkdown(markdown);
    expect(errors.map((error) => [error.lineNumber, error.errorRange])).toEqual([position]);
    expect(errors[0]?.errorDetail).toBe('Write the whole `Dataview: <Command>` command name as one code span');
    expect(errors[0]?.fixInfo).toBeNull();
  });

  it('should take the longest known command a plain name starts', async () => {
    const config = { additionalCommandNames: ['Dataview: Rebuild', 'Dataview: Rebuild index'] };
    expect(await fixMarkdown('Run Dataview: Rebuild index now.\n', config)).toBe('Run `Dataview: Rebuild index` now.\n');
    expect(await fixMarkdown('Run Dataview: Rebuild now.\n', config)).toBe('Run `Dataview: Rebuild` now.\n');
  });

  it('should read the command names a project adds and skip the ones it excludes', async () => {
    expect(await lintMarkdown('Run the Rebuild all command.\n')).toEqual([]);
    expect(await fixMarkdown('Run the Rebuild all command.\n', { additionalCommandNames: ['Rebuild all'] })).toBe('Run the `Rebuild all` command.\n');
    expect(await lintMarkdown('Run the **Toggle bold** command.\n', { excludedCommandNames: ['Toggle bold'] })).toEqual([]);
  });

  it('should read the plugin names a project adds and skip the ones it excludes', async () => {
    expect(await lintMarkdown('Run "My Plugin: Go" now.\n')).toEqual([]);
    expect(await lintMarkdown('Run "My Plugin: Go" now.\n', { additionalPluginNames: ['My Plugin'] })).toHaveLength(1);
    expect(await lintMarkdown('Run "Dataview: Index" now.\n', { excludedPluginNames: ['Dataview'] })).toEqual([]);
  });

  it.each([
    ['one code span', 'Run `Dataview: Index` now.\n'],
    ['one code span of a core command', 'Press `Toggle bold` now.\n'],
    ['a core command opening a sentence', 'Open settings is the first command.\n'],
    ['a UI label sharing a core command name, on a line that never says the word', 'Click **Zoom in** or the **New tab** menu item.\n'],
    ['an identifier after a plugin name', 'See `More Events`: `LabelledLinksApi` and More Events: LabelledLinksApi.\n'],
    ['a core command opening a list item', '- Toggle bold is a command.\n'],
    ['a UI label after a verb that only contains a run word', 'The rerun pressure: click **New tab**.\n'],
    ['a plugin name before lower-case prose', 'Requires Dataview: it must be installed.\n'],
    ['a core plugin name before an unknown command', 'Sync: Your vault is safe. Search: Find it.\n'],
    ['a bold plugin name alone', 'Use **Dataview** here.\n'],
    ['bold prose', 'This is **really important**.\n'],
    ['a code span holding the wrong shape', 'Never write `**Dataview: Index**`.\n'],
    ['a longer code span holding the plugin name', 'Call `Dataview.index` and `Toggle bold`.\n'],
    ['fenced code', '```\nRun the **Toggle bold** command\n```\n'],
    ['indented code', 'Text.\n\n    Run the **Toggle bold** command\n'],
    ['an ATX heading', '# Run the **Toggle bold** command\n'],
    ['a block quote', '> Run the **Toggle bold** command now.\n'],
    ['a link label', 'See [Run the **Toggle bold** command](https://example.com).\n'],
    ['HTML', '<div>\nRun the **Toggle bold** command\n</div>\n'],
    ['math', 'See $run the Toggle bold command$ now.\n'],
    ['an inline HTML element', 'See <b>Dataview: Index</b> now.\n'],
    ['a word that continues the name', 'Run the Toggle bolder command.\n'],
    ['a code span of lower-case prose after a plugin name', 'Requires Dataview: `npm i` first.\n'],
    ['a code span of an unknown command after a core plugin name', 'Search: `Find it` here.\n']
  ])('should leave %s alone', async (_label, markdown) => {
    expect(await lintMarkdown(markdown)).toEqual([]);
  });
});

describe('command-name-as-code with plugin-name-as-code', () => {
  it.each([
    ['plain text of a known command', 'Use Dataview: Rebuild index.\n', 'Use `Dataview: Rebuild index`.\n'],
    ['bold plain text', 'Use **Dataview: Index**.\n', 'Use `Dataview: Index`.\n'],
    ['quoted plain text', 'Use "Dataview: Index".\n', 'Use `Dataview: Index`.\n'],
    ['a code span over the command half', 'Use Dataview: `Index`.\n', 'Use `Dataview: Index`.\n']
  ])('should together fix %s to one code span', async (_label, markdown, expected) => {
    expect(await fixWithBothRules(markdown)).toBe(expected);
  });

  it('should leave a plugin name opening a command to command-name-as-code', async () => {
    const errors = await lintWith('Use Dataview: Index and Dataview.\n', [pluginNameAsCodeRule], { [PLUGIN_NAME_AS_CODE_RULE_NAME]: true });
    expect(errors.map((error) => error.errorRange)).toEqual([[25, 8]]);
  });
});
