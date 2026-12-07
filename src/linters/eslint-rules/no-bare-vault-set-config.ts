/**
 * @file
 *
 * ESLint rule: no-bare-vault-set-config
 *
 * Reports a bare `vault.setConfig(...)` call in an integration test and points it to the harness helpers
 * `lib.useVaultConfig` and `lib.withVaultConfig` from `obsidian-integration-testing` (18.4.0 and later). A bare
 * `setConfig` can be undone: Obsidian saves it to `app.json` about a second later, the file watcher then queues a
 * debounced `vault.reloadConfig`, and on a slow device (an Android emulator, a loaded machine) that reload can read a
 * value saved earlier and overwrite the one the test has just set. The test then runs, or a capture suite takes its
 * screenshot, against the old value. The harness helpers hold `reloadConfig` off while the values are set, save them,
 * and put the previous values back on restore.
 *
 * The rule reads syntax only: a call of a method named `setConfig` on a receiver that is the identifier `vault` or a
 * member named `vault` (`app.vault.setConfig`, `this.app.vault.setConfig`, `const { vault } = app; vault.setConfig`).
 * Any other `setConfig`, such as `vi.setConfig`, is not its business. It has no autofix, since the override has to be
 * restored, which the call site does not say how. The shared configuration turns it on for integration tests only:
 * shipped plugin code that changes a vault setting on the user's request has no harness to reach for. A genuine
 * exception disables the rule on the line with its reason.
 */
import type { TSESTree } from '@typescript-eslint/utils';
import type { Rule } from 'eslint';

import { toTSESTreeNode } from '@mnaoumov/typescript-dev-toolkit/linters/eslint-rules/ts-estree-node';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import {
  AST_NODE_TYPES,
  TSESLint
} from '@typescript-eslint/utils';

/**
 * Message ID reported for a bare `vault.setConfig` call.
 */
export const MESSAGE_ID = 'noBareVaultSetConfig';

const SET_CONFIG_METHOD_NAME = 'setConfig';
const VAULT_NAME = 'vault';

/**
 * ESLint rule reporting a bare `vault.setConfig` call, pointing it to the harness `lib.useVaultConfig` and
 * `lib.withVaultConfig`.
 */
export const noBareVaultSetConfig: Rule.RuleModule = {
  create(context) {
    type RuleContext = Readonly<TSESLint.RuleContext<typeof MESSAGE_ID, []>>;
    const tsContext = castTo<RuleContext>(context);
    return {
      CallExpression(node: Rule.Node): void {
        const { callee } = toTSESTreeNode(node) as TSESTree.CallExpression;
        if (
          callee.type !== AST_NODE_TYPES.MemberExpression || getPropertyName(callee) !== SET_CONFIG_METHOD_NAME
          || !isVaultReceiver(callee.object)
        ) {
          return;
        }

        tsContext.report({
          messageId: MESSAGE_ID,
          node: callee.property
        });
      }
    };
  },
  meta: {
    docs: {
      description: 'Disallow a bare `vault.setConfig` in an integration test, which a late `vault.reloadConfig` can undo; use the harness `lib.useVaultConfig` or `lib.withVaultConfig`'
    },
    messages: {
      [MESSAGE_ID]: 'A bare `vault.setConfig` can be undone by a late `vault.reloadConfig` on a slow device. Use `await lib.useVaultConfig({ values: { ... } })` and `restore()` it in a `finally` or an `afterEach`, or `await lib.withVaultConfig({ callback, values: { ... } })` for a flow inside one evaluation (`obsidian-integration-testing` 18.4.0+).'
    },
    schema: [],
    type: 'problem'
  }
};

function getPropertyName(memberExpression: TSESTree.MemberExpression): null | string {
  if (!memberExpression.computed) {
    return memberExpression.property.type === AST_NODE_TYPES.Identifier ? memberExpression.property.name : null;
  }

  return memberExpression.property.type === AST_NODE_TYPES.Literal && typeof memberExpression.property.value === 'string'
    ? memberExpression.property.value
    : null;
}

function isVaultReceiver(receiver: TSESTree.Expression): boolean {
  let expression = receiver;
  while (expression.type === AST_NODE_TYPES.TSNonNullExpression) {
    expression = expression.expression;
  }

  switch (expression.type) {
    case AST_NODE_TYPES.Identifier: {
      return expression.name === VAULT_NAME;
    }
    case AST_NODE_TYPES.MemberExpression: {
      return getPropertyName(expression) === VAULT_NAME;
    }
    default: {
      return false;
    }
  }
}
