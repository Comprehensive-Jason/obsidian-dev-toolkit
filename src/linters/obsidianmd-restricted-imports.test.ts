/**
 * @file
 *
 * Unit tests for `obsidianmd-restricted-imports.ts`, including a check that `eslint-plugin-obsidianmd`'s recommended
 * config still ships the rule entry it moves.
 */

import type { Linter } from 'eslint';

// eslint-disable-next-line import-x/no-rename-default -- The default export name `plugin` is too confusing.
import obsidianmd from 'eslint-plugin-obsidianmd';
import {
  describe,
  expect,
  it
} from 'vitest';

import {
  CORE_RESTRICTED_IMPORTS_RULE_NAME,
  DEPRECATED_RESTRICTED_IMPORTS_RULE_NAME,
  moveRestrictedImportsToCoreRule
} from './obsidianmd-restricted-imports.ts';

describe('moveRestrictedImportsToCoreRule', () => {
  it('returns the config unchanged when it has no rules', () => {
    const config: Linter.Config = {};
    expect(moveRestrictedImportsToCoreRule(config)).toBe(config);
  });

  it('returns the config unchanged when the deprecated rule is a bare severity', () => {
    const config: Linter.Config = { rules: { [DEPRECATED_RESTRICTED_IMPORTS_RULE_NAME]: 'off' } };
    expect(moveRestrictedImportsToCoreRule(config)).toBe(config);
  });

  it('moves the options to the core rule at error, and keeps the rest of the config', () => {
    const config: Linter.Config = {
      files: ['a.ts'],
      rules: {
        [CORE_RESTRICTED_IMPORTS_RULE_NAME]: 'off',
        [DEPRECATED_RESTRICTED_IMPORTS_RULE_NAME]: ['warn', 'axios', 'got'],
        other: 'warn'
      }
    };
    expect(moveRestrictedImportsToCoreRule(config)).toEqual({
      files: ['a.ts'],
      rules: {
        [CORE_RESTRICTED_IMPORTS_RULE_NAME]: ['error', 'axios', 'got'],
        [DEPRECATED_RESTRICTED_IMPORTS_RULE_NAME]: 'off',
        other: 'warn'
      }
    });
  });

  it('pins the premise: upstream still turns the deprecated rule on', () => {
    const entries = obsidianmd.configs.recommended.map((config) => config.rules?.[DEPRECATED_RESTRICTED_IMPORTS_RULE_NAME]);
    expect(entries.some((entry) => Array.isArray(entry))).toBe(true);
  });
});
