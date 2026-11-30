/**
 * @file
 *
 * ESLint rule: no-create-element
 *
 * Reports a `createElement()` call on any object: `el.ownerDocument.createElement('span')`,
 * `activeDocument.createElement('div')`, `doc?.createElement(tag)`. The community directory's scorecard warns "Uses
 * document.createElement instead of Obsidian's createEl helpers" for such a call whatever object it is made on, while
 * `obsidianmd/prefer-create-el` reports it only where it can offer a helper on that document's window, and
 * `obsidian.d.ts` types `Document.win` and `activeWindow` as a plain `Window`, without the helpers. So a CodeMirror
 * widget's `view.dom.ownerDocument.createElement('span')` passed the shared lint with no finding and still cost the
 * plugin its scorecard grade.
 *
 * The one call left to `obsidianmd/prefer-create-el` is `document.createElement(tag)` with one argument on the global
 * `document`, which that rule reports with an autofix, so the two never report the same call. A `document` bound in
 * the file (a parameter, local or import) is not the global and is reported here. `createElementNS()` is not reported:
 * no scorecard has shown it.
 *
 * There is no autofix: the replacement is `createEl()`, `createDiv()` or `createSpan()` on the parent element, which
 * the call does not name. A module that must build the element natively, such as a polyfill of Obsidian's helpers or
 * code for an iframe's document, whose window has no helpers, disables the rule on that line with its reason. Tests
 * are not linted by it.
 *
 * Re-implemented after the `no-create-element` check of `obsidian-plugin-dev-kit` 0.4.1 (`src/scanner/code-checks.ts`,
 * https://github.com/Dimagious/obsidian-plugin-dev-kit), which matches the call textually.
 *
 * Copyright (c) 2026 Dmitriy Yurkin. Licensed under the MIT License:
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
 * documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
 * rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
 * persons to whom the Software is furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
 * Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
 * WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
 * COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
 * OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */

import type { Rule } from 'eslint';
import type { CallExpression } from 'estree';

/**
 * Message ID reported for a `createElement()` call.
 */
export const MESSAGE_ID = 'noCreateElement';

const CREATE_ELEMENT_NAME = 'createElement';
const DOCUMENT_NAME = 'document';

type Scope = ReturnType<Rule.RuleContext['sourceCode']['getScope']>;

/**
 * ESLint rule reporting a `createElement()` call on any object.
 */
export const noCreateElement: Rule.RuleModule = {
  create(context) {
    return {
      CallExpression(node: CallExpression & Rule.NodeParentExtension): void {
        const callee = node.callee;
        if (
          callee.type !== 'MemberExpression' || callee.computed || callee.property.type !== 'Identifier'
          || callee.property.name !== CREATE_ELEMENT_NAME
        ) {
          return;
        }

        if (
          node.arguments.length === 1 && callee.object.type === 'Identifier' && callee.object.name === DOCUMENT_NAME
          && !hasLocalBinding(context.sourceCode.getScope(node), DOCUMENT_NAME)
        ) {
          // `obsidianmd/prefer-create-el` reports this one, with an autofix.
          return;
        }

        context.report({
          messageId: MESSAGE_ID,
          node
        });
      }
    };
  },
  meta: {
    docs: {
      description: 'Disallow `createElement()` on any object, which the community directory scorecard reports, in favour of Obsidian\'s `createEl()` helpers'
    },
    messages: {
      [MESSAGE_ID]: 'The community directory scorecard reports every `createElement()` call. Use `createEl()`, `createDiv()` or `createSpan()` on the parent element to create the element in place. If the native call is needed (a polyfill, an iframe\'s document), disable this rule on the line with the reason.'
    },
    schema: [],
    type: 'suggestion'
  }
};

/**
 * Tells whether a declaration in the file binds a value named `name` where `scope` can see it. A global from the
 * environment or the TypeScript lib has no definition in the file, and a type-only binding is not a value.
 *
 * @param scope - The scope the name is read in.
 * @param name - The name.
 * @returns Whether the name resolves to a binding of the file.
 */
function hasLocalBinding(scope: null | Scope, name: string): boolean {
  for (let current = scope; current; current = current.upper) {
    const variable = current.set.get(name);
    if (variable && variable.defs.length > 0 && isValueVariable(variable)) {
      return true;
    }
  }

  return false;
}

/**
 * Tells whether a scope variable is a value binding. `typescript-eslint`'s scope manager tells value and type bindings
 * apart; `eslint-scope` knows values only.
 *
 * @param variable - The variable.
 * @returns Whether it binds a value.
 */
function isValueVariable(variable: object): boolean {
  return !('isValueVariable' in variable) || variable.isValueVariable !== false;
}
