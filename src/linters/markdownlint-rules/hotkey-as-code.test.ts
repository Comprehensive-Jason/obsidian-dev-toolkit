import type { LintError } from 'markdownlint';

import { applyFixes } from 'markdownlint';
import { lint } from 'markdownlint/promise';
import {
  describe,
  expect,
  it
} from 'vitest';

import {
  HOTKEY_AS_CODE_RULE_NAME,
  hotkeyAsCodeRule
} from './hotkey-as-code.ts';

async function fixMarkdown(markdown: string): Promise<string> {
  return applyFixes(markdown, await lintMarkdown(markdown));
}

async function lintMarkdown(markdown: string): Promise<LintError[]> {
  const results = await lint({
    config: { default: false, [HOTKEY_AS_CODE_RULE_NAME]: true },
    customRules: [hotkeyAsCodeRule],
    strings: { content: markdown }
  });
  return results['content'] ?? [];
}

describe('hotkey-as-code', () => {
  it('should report a split chord with its position and the span to write', async () => {
    const errors = await lintMarkdown('Press `Ctrl` + `Shift` + `I` now.\n');
    expect(errors.map((error) => [error.lineNumber, error.errorRange, error.errorDetail])).toEqual([[1, [7, 22], 'Write `Ctrl + Shift + I` as one code span']]);
  });

  it.each([
    ['a modifier and a letter', 'Press `Ctrl` + `P`.\n', 'Press `Ctrl + P`.\n'],
    ['two modifiers and a letter', 'Press `Ctrl` + `Shift` + `I` now.\n', 'Press `Ctrl + Shift + I` now.\n'],
    ['a chord with no spaces around the plus', 'Press `Cmd`+`K`.\n', 'Press `Cmd+K`.\n'],
    ['a named key', 'Press `Shift` + `Enter` to break the line.\n', 'Press `Shift + Enter` to break the line.\n'],
    ['a function key', 'Press `Alt` + `F4`.\n', 'Press `Alt + F4`.\n'],
    ['an upper-case key name', 'Press `Shift` + `ESC`.\n', 'Press `Shift + ESC`.\n'],
    ['a punctuation key', 'Press `Mod` + `,` for settings.\n', 'Press `Mod + ,` for settings.\n'],
    ['a long-form modifier', 'Press `Option` + `Command` + `ArrowUp`.\n', 'Press `Option + Command + ArrowUp`.\n'],
    ['a lower-case modifier', 'Press `ctrl` + `p`.\n', 'Press `ctrl + p`.\n'],
    ['a Ctrl/Cmd alternative', 'Press `Ctrl`/`Cmd` + `P`.\n', 'Press `Ctrl/Cmd + P`.\n'],
    ['a spaced Ctrl / Cmd alternative', 'Press `Ctrl` / `Cmd` + `P`.\n', 'Press `Ctrl / Cmd + P`.\n'],
    ['a span already holding part of the chord', 'Press `Ctrl + Shift` + `I`.\n', 'Press `Ctrl + Shift + I`.\n'],
    ['a padded double-backtick span', 'Press ``Ctrl`` + `P`.\n', 'Press `Ctrl + P`.\n'],
    ['the backtick key', 'Press `Ctrl` + `` ` `` to toggle.\n', 'Press `` Ctrl + ` `` to toggle.\n'],
    ['two chords on one line', 'Press `Ctrl` + `C`, then `Ctrl` + `V`.\n', 'Press `Ctrl + C`, then `Ctrl + V`.\n'],
    ['a chord in a list item and a table cell', '- Press `Win` + `D`\n\n| a |\n| - |\n| `Meta` + `K` |\n', '- Press `Win + D`\n\n| a |\n| - |\n| `Meta + K` |\n'],
    ['a chord in emphasis', 'Press **`Ctrl` + `P`** now.\n', 'Press **`Ctrl + P`** now.\n']
  ])('should fix %s', async (_label, markdown, expected) => {
    expect(await fixMarkdown(markdown)).toBe(expected);
  });

  it.each([
    ['one code span over the chord', 'Press `Ctrl + Shift + I` now.\n'],
    ['a modifier joined to a mouse action', 'Use `Alt` + click to select.\n'],
    ['an alternative joined to a mouse action', 'Use `Ctrl` / `Cmd` + click to open in a new tab.\n'],
    ['a chord continued by a mouse action', 'Use `Ctrl` + `Shift` + click.\n'],
    ['a chord after a plain key', 'Use click + `Ctrl` + `P`.\n'],
    ['code identifiers joined by a plus', 'It calls `loadPlugin` + `manifests` first.\n'],
    ['tool names joined by a plus', 'The site is `Astro` + `Starlight`.\n'],
    ['a modifier then an identifier', 'Join `Shift` + `selectionRange` here.\n'],
    ['alternatives with no plus', 'Press `Ctrl`/`Cmd` alone.\n'],
    ['spans joined by a word', 'Press `Ctrl` and `P`.\n'],
    ['one modifier span', 'Hold `Shift`.\n'],
    ['a chord in a heading', '# Press `Ctrl` + `P`\n'],
    ['a chord in a block quote', '> Press `Ctrl` + `P`\n'],
    ['a chord in a link label', 'See [`Ctrl` + `P`](https://example.com).\n'],
    ['a chord in a fenced block', '```\nPress `Ctrl` + `P`\n```\n']
  ])('should leave alone %s', async (_label, markdown) => {
    expect(await lintMarkdown(markdown)).toEqual([]);
  });
});
