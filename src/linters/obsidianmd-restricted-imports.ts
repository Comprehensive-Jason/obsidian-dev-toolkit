/**
 * @file
 *
 * Moves the restricted-imports ban of `eslint-plugin-obsidianmd`'s recommended config from the deprecated
 * `@typescript-eslint/no-restricted-imports` to the core `no-restricted-imports`.
 *
 * The preset turns the `typescript-eslint` rule on and the core rule off, because the core rule had no
 * `allowTypeImports` option. It has one now, with the same schema, and `typescript-eslint` deprecated its copy. The
 * generic configuration fails `lint` on a deprecated rule that is turned on, so without this move every Obsidian
 * plugin's `lint` would fail.
 */

import type { Linter } from 'eslint';

/**
 * The core rule that replaces the deprecated one.
 */
export const CORE_RESTRICTED_IMPORTS_RULE_NAME = 'no-restricted-imports';

/**
 * The deprecated rule the preset turns on.
 */
export const DEPRECATED_RESTRICTED_IMPORTS_RULE_NAME = '@typescript-eslint/no-restricted-imports';

/**
 * Turns the deprecated rule off in a config and the core rule on at `error`, with the deprecated rule's options.
 *
 * @param config - The config.
 * @returns The config, unchanged when it does not give the deprecated rule options, otherwise a changed copy.
 */
export function moveRestrictedImportsToCoreRule(config: Linter.Config): Linter.Config {
  const ruleEntry = config.rules?.[DEPRECATED_RESTRICTED_IMPORTS_RULE_NAME];
  if (!Array.isArray(ruleEntry)) {
    return config;
  }

  const [, ...options] = ruleEntry as unknown[];
  return {
    ...config,
    rules: {
      ...config.rules,
      [CORE_RESTRICTED_IMPORTS_RULE_NAME]: ['error', ...options],
      [DEPRECATED_RESTRICTED_IMPORTS_RULE_NAME]: 'off'
    }
  };
}
