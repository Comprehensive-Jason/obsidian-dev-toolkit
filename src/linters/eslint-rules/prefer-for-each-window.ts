/**
 * @file
 *
 * ESLint rule: prefer-for-each-window
 *
 * Reports a `workspace.on('window-open', ...)` subscription and points it to `forEachWindow` from
 * `@mnaoumov/obsidian-lib`. A hand-rolled `window-open` handler sees only the pop-out windows opened after it
 * subscribes: it misses the main window and every pop-out already open when the plugin loads, unless the code
 * repeats itself for those, and it has to pair itself with a `window-close` handler and a `Set` or `Map` of windows
 * to clean up. `forEachWindow({ app, callback, component })` runs the callback for the main window at once and for
 * every existing and future pop-out after layout ready, and runs the cleanup the callback returns when that window
 * closes or the component unloads. For a DOM listener on every window or document,
 * `AllWindowsEventComponent.registerAllWindowsDomEvent` and `registerAllDocumentsDomEvent` do the same.
 *
 * The rule reads syntax only: a call of a method named `on` whose first argument is the string `'window-open'`. It
 * has no autofix, since the handler's body and its cleanup have to be rewritten into the callback. A genuine
 * exception, such as `forEachWindow`'s own implementation, disables the rule on the line with its reason.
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
 * Message ID reported for a hand-rolled `window-open` subscription.
 */
export const MESSAGE_ID = 'preferForEachWindow';

const ON_METHOD_NAME = 'on';
const WINDOW_OPEN_EVENT_NAME = 'window-open';

/**
 * ESLint rule preferring `forEachWindow` from `@mnaoumov/obsidian-lib` over a hand-rolled `window-open` subscription.
 */
export const preferForEachWindow: Rule.RuleModule = {
  create(context) {
    type RuleContext = Readonly<TSESLint.RuleContext<typeof MESSAGE_ID, []>>;
    const tsContext = castTo<RuleContext>(context);
    return {
      CallExpression(node: Rule.Node): void {
        const callExpression = toTSESTreeNode(node) as TSESTree.CallExpression;
        const eventNameNode = getWindowOpenEventNameNode(callExpression);
        if (eventNameNode) {
          tsContext.report({
            messageId: MESSAGE_ID,
            node: eventNameNode
          });
        }
      }
    };
  },
  meta: {
    docs: {
      description: 'Prefer `forEachWindow` from `@mnaoumov/obsidian-lib` over a hand-rolled `workspace.on(\'window-open\')` subscription'
    },
    messages: {
      [MESSAGE_ID]: 'Use `forEachWindow({ app, callback, component })` from `@mnaoumov/obsidian-lib/components/all-windows-event-component` instead of subscribing to `window-open`: it also covers the main window and the pop-outs already open, and runs the cleanup the callback returns when a window closes. For a DOM listener, use `AllWindowsEventComponent.registerAllWindowsDomEvent` or `registerAllDocumentsDomEvent`.'
    },
    schema: [],
    type: 'suggestion'
  }
};

function getMethodName(callee: TSESTree.Expression): null | string {
  if (callee.type !== AST_NODE_TYPES.MemberExpression) {
    return null;
  }

  if (!callee.computed) {
    return callee.property.type === AST_NODE_TYPES.Identifier ? callee.property.name : null;
  }

  return callee.property.type === AST_NODE_TYPES.Literal && typeof callee.property.value === 'string' ? callee.property.value : null;
}

function getWindowOpenEventNameNode(callExpression: TSESTree.CallExpression): null | TSESTree.Node {
  if (getMethodName(callExpression.callee) !== ON_METHOD_NAME) {
    return null;
  }

  const [eventName] = callExpression.arguments;
  if (eventName?.type === AST_NODE_TYPES.Literal && eventName.value === WINDOW_OPEN_EVENT_NAME) {
    return eventName;
  }

  if (
    eventName?.type === AST_NODE_TYPES.TemplateLiteral && eventName.expressions.length === 0
    && eventName.quasis[0]?.value.cooked === WINDOW_OPEN_EVENT_NAME
  ) {
    return eventName;
  }

  return null;
}
