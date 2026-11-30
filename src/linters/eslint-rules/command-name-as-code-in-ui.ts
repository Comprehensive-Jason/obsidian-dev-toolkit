/**
 * @file
 *
 * ESLint rule: command-name-as-code-in-ui
 *
 * Reports a command name shown in UI as bold or plain text. In UI the whole `Plugin: Command` string is ONE code
 * element, built with `appendCodeBlock()` into a `DocumentFragment`, or with `createFragmentWithCodeBlocks()` and
 * `asCodeBlock()`, from `@mnaoumov/obsidian-lib`'s `html-element.ts`. It is the sibling of `plugin-name-as-code-in-ui`.
 *
 * Detection is best effort, by call shape and by name, without type information. UI text is the first argument of
 * `new Notice(...)`, of `setName`, `setDesc`, `setText`, `appendText` or `setTitle` called on anything, and the `text`
 * property of an options object passed to `createEl`, `createDiv` or `createSpan`. A string literal, a template literal
 * and a `+` concatenation are read as a sequence of text and interpolated values, and each branch of a `? :` on its
 * own. Reported there:
 *
 * - a command name interpolated as text: `command.name`, `command?.name`, `findCommand(...)?.name`, or an identifier or
 *   property named like `commandName` / `OPEN_DEMO_VAULT_COMMAND_NAME`;
 * - a value interpolated right next to the word `command`, as in `` `The command ${name} ...` `` or
 *   `` `'${name}' command` ``;
 * - a name quoted next to the word `command` in text: `'The \'X\' command'`, `'"X" command'`;
 * - inside `createEl('b' | 'strong', ...)`, a command name as above, or text holding `<plugin name>: <command>`;
 * - an `appendText(': Command')` statement directly after an `appendCodeBlock(..., <plugin name>)` statement: the
 *   half-span shape, which puts only the plugin name in code.
 *
 * Not reported: a command's own `name` in `addCommand`, which cannot hold markup; an `appendText(' command ...')`
 * after an `appendCodeBlock(...)` call, which is the intended shape; a value named like an id (`commandId`) next to the
 * word `command`, which is not a display name; an `appendText(': ...')` whose next word is lower case, which is prose
 * rather than a sentence-case command; and a `setTitle(...)` or `titleEl.setText(...)` whose whole text is a command
 * name, which is the heading of that command's own modal or view rather than a mention of it. There is no autofix: building a fragment is a
 * rewrite of the call, and often of a translation key.
 */

import type { Rule } from 'eslint';
import type {
  CallExpression,
  Expression,
  NewExpression,
  Node,
  SpreadElement
} from 'estree';

import type { PluginNameRuleOptions } from '../plugin-names.ts';

import { getPluginNames } from '../plugin-names.ts';
import { PLUGIN_NAME_RULE_SCHEMA } from './plugin-name-as-code.ts';

/**
 * Message ID reported for a command name interpolated into UI text.
 */
export const COMMAND_NAME_MESSAGE_ID = 'commandNameAsCodeInUi';

/**
 * Message ID reported for a value interpolated next to the word `command` in UI text.
 */
export const NEXT_TO_COMMAND_WORD_MESSAGE_ID = 'valueNextToCommandWord';

/**
 * Message ID reported for a name quoted next to the word `command` in UI text.
 */
export const QUOTED_COMMAND_NAME_MESSAGE_ID = 'quotedCommandName';

/**
 * Message ID reported for a command name in a bold element.
 */
export const BOLD_COMMAND_NAME_MESSAGE_ID = 'boldCommandName';

/**
 * Message ID reported for a `Plugin: Command` string whose plugin name alone is in code.
 */
export const SPLIT_COMMAND_NAME_MESSAGE_ID = 'splitCommandName';

/**
 * The methods whose first argument is shown in UI and may be a `DocumentFragment`.
 */
const UI_TEXT_METHOD_NAMES = new Set(['appendText', 'setDesc', 'setName', 'setText', 'setTitle']);

/**
 * The element factories whose options object carries UI text in `text`.
 */
const ELEMENT_FACTORY_NAMES = new Set(['createDiv', 'createEl', 'createSpan']);

/**
 * The tags that render their text in bold.
 */
const BOLD_TAG_NAMES = new Set(['b', 'strong']);

/**
 * A name that holds a command's name: `commandName`, `COMMAND_NAME`, `OPEN_DEMO_VAULT_COMMAND_NAME`.
 */
const COMMAND_NAME_IDENTIFIER_REGEXP = /command_?name$/iu;

/**
 * A name that holds a command object: `command`, `cmd`, `openCommand`.
 */
const COMMAND_OBJECT_IDENTIFIER_REGEXP = /(?:^cmd|command)$/iu;

/**
 * A call that returns a command object: `findCommand(...)`, `getCommand(...)`.
 */
const COMMAND_GETTER_NAME_REGEXP = /command/iu;

/**
 * A name that holds a plugin's display name: `pluginName`, `PLUGIN_NAME`.
 */
const PLUGIN_NAME_IDENTIFIER_REGEXP = /plugin_?name$/iu;

/**
 * Text that ends with the word `command`, optionally followed by an opening quote, right before an interpolation.
 */
const ENDS_WITH_COMMAND_WORD_REGEXP = /\bcommand\s*["'‘“]?$/iu;

/**
 * Text that starts with the word `command`, optionally after a closing quote, right after an interpolation.
 */
const STARTS_WITH_COMMAND_WORD_REGEXP = /^["'’”]?\s*command\b/iu;

/**
 * A quoted name right before the word `command`: `'X' command`, `"X" command`.
 */
const QUOTED_BEFORE_COMMAND_WORD_REGEXP = /["'‘“][^"'‘’“”\n]+["'’”]\s+command\b/iu;

/**
 * A quoted name right after the word `command`: `command 'X'`, `command "X"`.
 */
const QUOTED_AFTER_COMMAND_WORD_REGEXP = /\bcommand\s+["'‘“][^"'‘’“”\n]+["'’”]/iu;

/**
 * The text an `appendText` call adds after a plugin name to make it a `Plugin: Command` string. A command name is in
 * sentence case, so a lower-case word after the colon (`: turns on the ...`) is ordinary prose.
 */
const COMMAND_SUFFIX_REGEXP = /^:\s*\p{Lu}/u;

/**
 * A name that holds an id rather than a display name: `commandId`, `fullCommandId`, `COMMAND_ID`, `id`.
 */
const ID_IDENTIFIER_REGEXP = /(?:^id|Id|_ID)$/u;

/**
 * An interpolated value in UI text.
 */
interface UiTextExpressionPart {
  readonly kind: 'expression';
  readonly node: Node;
}

/**
 * Literal text in UI text.
 */
interface UiTextLiteralPart {
  readonly kind: 'text';
  readonly node: Node;
  readonly text: string;
}

/**
 * One piece of UI text: literal text, or an interpolated value.
 */
type UiTextPart = UiTextExpressionPart | UiTextLiteralPart;

/**
 * ESLint rule requiring a command name shown in UI to be built with `appendCodeBlock()`, as one code element.
 */
export const commandNameAsCodeInUi: Rule.RuleModule = {
  create(context) {
    const options = context.options[0] as PluginNameRuleOptions | undefined;
    const pluginNames = getPluginNames({
      additionalPluginNames: options?.additionalPluginNames,
      cwd: context.cwd,
      excludedPluginNames: options?.excludedPluginNames
    });
    const pluginCommandRegExps = pluginNames.map((pluginName) => new RegExp(String.raw`(?:^|[^\p{L}\p{N}])${escapeRegExp(pluginName)}: \S`, 'u'));

    return {
      CallExpression(node: CallExpression): void {
        const calleeName = getCalleeName(node);
        if (calleeName === null) {
          return;
        }

        if (UI_TEXT_METHOD_NAMES.has(calleeName) && node.callee.type === 'MemberExpression') {
          const isTitle = calleeName === 'setTitle' || getTrailingName(node.callee.object) === 'titleEl';
          inspectArgument(node.arguments[0], isTitle);
          if (calleeName === 'appendText') {
            inspectSplitCommandName(node);
          }
          return;
        }

        if (!ELEMENT_FACTORY_NAMES.has(calleeName)) {
          return;
        }

        const isBold = calleeName === 'createEl' && isBoldTag(node.arguments[0]);
        for (const argument of node.arguments) {
          if (argument.type !== 'ObjectExpression') {
            continue;
          }
          for (const property of argument.properties) {
            if (property.type === 'Property' && !property.computed && getKeyName(property.key) === 'text') {
              inspectUiText(property.value, isBold, false);
            }
          }
        }
      },
      NewExpression(node: NewExpression): void {
        if (node.callee.type === 'Identifier' && node.callee.name === 'Notice') {
          inspectArgument(node.arguments[0], false);
        }
      }
    };

    function inspectArgument(argument: Expression | SpreadElement | undefined, isTitle: boolean): void {
      if (argument && argument.type !== 'SpreadElement') {
        inspectUiText(argument, false, isTitle);
      }
    }

    function inspectUiText(node: Node, isBold: boolean, isTitle: boolean): void {
      if (node.type === 'ConditionalExpression') {
        inspectUiText(node.consequent, isBold, isTitle);
        inspectUiText(node.alternate, isBold, isTitle);
        return;
      }

      const parts = flattenUiText(node);
      const reportedNodes = new Set<Node>();

      // A modal or view titled with exactly a command's name is that command's heading, not a mention of the command.
      const isWholeTitle = isTitle && parts.length === 1;
      if (!isWholeTitle) {
        reportCommandNameExpressions(parts, isBold, reportedNodes);
      }

      for (let index = 0; index < parts.length; index++) {
        const part = parts[index];
        if (part?.kind === 'text') {
          inspectTextPart(part, parts[index - 1], parts[index + 1], isBold, reportedNodes);
        }
      }
    }

    function reportCommandNameExpressions(parts: readonly UiTextPart[], isBold: boolean, reportedNodes: Set<Node>): void {
      for (const part of parts) {
        if (part.kind !== 'expression' || !isCommandNameExpression(part.node)) {
          continue;
        }

        context.report({
          messageId: isBold ? BOLD_COMMAND_NAME_MESSAGE_ID : COMMAND_NAME_MESSAGE_ID,
          node: part.node
        });
        reportedNodes.add(part.node);
      }
    }

    function inspectTextPart(
      part: UiTextLiteralPart,
      previousPart: UiTextPart | undefined,
      nextPart: UiTextPart | undefined,
      isBold: boolean,
      reportedNodes: Set<Node>
    ): void {
      if (QUOTED_BEFORE_COMMAND_WORD_REGEXP.test(part.text) || QUOTED_AFTER_COMMAND_WORD_REGEXP.test(part.text)) {
        context.report({ messageId: QUOTED_COMMAND_NAME_MESSAGE_ID, node: part.node });
      }

      // An interpolated value right after the text stands for the command: `${pluginName}: ${commandName}`.
      if (isBold && hasPluginCommandShape(nextPart?.kind === 'expression' ? `${part.text}value` : part.text)) {
        context.report({ messageId: BOLD_COMMAND_NAME_MESSAGE_ID, node: part.node });
      }

      if (nextPart?.kind === 'expression' && ENDS_WITH_COMMAND_WORD_REGEXP.test(part.text)) {
        reportNextToCommandWord(nextPart.node, reportedNodes);
      }

      if (previousPart?.kind === 'expression' && STARTS_WITH_COMMAND_WORD_REGEXP.test(part.text)) {
        reportNextToCommandWord(previousPart.node, reportedNodes);
      }
    }

    function reportNextToCommandWord(node: Node, reportedNodes: Set<Node>): void {
      if (reportedNodes.has(node) || isIdExpression(node)) {
        return;
      }
      reportedNodes.add(node);
      context.report({ messageId: NEXT_TO_COMMAND_WORD_MESSAGE_ID, node });
    }

    function hasPluginCommandShape(text: string): boolean {
      return pluginCommandRegExps.some((regExp) => regExp.test(text));
    }

    function inspectSplitCommandName(node: CallExpression): void {
      const [argument] = node.arguments;
      if (argument?.type !== 'Literal' || typeof argument.value !== 'string' || !COMMAND_SUFFIX_REGEXP.test(argument.value)) {
        return;
      }

      const previousCall = getPreviousStatementCall(node);
      if (!previousCall || getCalleeName(previousCall) !== 'appendCodeBlock') {
        return;
      }

      const codeArgument = previousCall.arguments[1];
      if (codeArgument && codeArgument.type !== 'SpreadElement' && isPluginNameExpression(codeArgument)) {
        context.report({ messageId: SPLIT_COMMAND_NAME_MESSAGE_ID, node });
      }
    }

    function isPluginNameExpression(node: Expression): boolean {
      if (node.type === 'Literal') {
        return typeof node.value === 'string' && pluginNames.includes(node.value);
      }

      const expression = node.type === 'ChainExpression' ? node.expression : node;
      const name = getTrailingName(expression);
      if (name === null) {
        return false;
      }

      if (PLUGIN_NAME_IDENTIFIER_REGEXP.test(name)) {
        return true;
      }

      return name === 'name' && expression.type === 'MemberExpression' && getTrailingName(expression.object) === 'manifest';
    }
  },
  meta: {
    docs: {
      description: 'Require a command name shown in UI to be built with `appendCodeBlock()`, as one inline-code element'
    },
    messages: {
      [BOLD_COMMAND_NAME_MESSAGE_ID]: 'A command name is shown in UI in bold. Build the whole `Plugin: Command` string with `appendCodeBlock()` into a `DocumentFragment`, or with `createFragmentWithCodeBlocks()` and `asCodeBlock()`, from `@mnaoumov/obsidian-lib`\'s `html-element.ts`.',
      [COMMAND_NAME_MESSAGE_ID]: 'A command name is shown in UI as plain text. Build the whole `Plugin: Command` string with `appendCodeBlock()` into a `DocumentFragment`, or with `createFragmentWithCodeBlocks()` and `asCodeBlock()`, from `@mnaoumov/obsidian-lib`\'s `html-element.ts`.',
      [NEXT_TO_COMMAND_WORD_MESSAGE_ID]: 'A value next to the word `command` is shown in UI as plain text. If it is a command name, build the whole `Plugin: Command` string with `appendCodeBlock()`, or with `createFragmentWithCodeBlocks()` and `asCodeBlock()`, from `@mnaoumov/obsidian-lib`\'s `html-element.ts`.',
      [QUOTED_COMMAND_NAME_MESSAGE_ID]: 'A command name is quoted in UI text instead of shown as code. Build the whole `Plugin: Command` string with `appendCodeBlock()`, or with `createFragmentWithCodeBlocks()` and `asCodeBlock()`, from `@mnaoumov/obsidian-lib`\'s `html-element.ts`.',
      [SPLIT_COMMAND_NAME_MESSAGE_ID]: 'Only the plugin name of a `Plugin: Command` string is in code. Pass the whole `Plugin: Command` string to one `appendCodeBlock()` call.'
    },
    schema: PLUGIN_NAME_RULE_SCHEMA,
    type: 'suggestion'
  }
};

/**
 * Escapes a string for use inside a regular expression.
 *
 * @param text - The text.
 * @returns The escaped text.
 */
function escapeRegExp(text: string): string {
  return text.replaceAll(/[$()*+.?[\\\]^{|}]/gu, '\\$&');
}

/**
 * Reads UI text as a sequence of literal text and interpolated values, through `+` concatenations and template
 * literals.
 *
 * @param node - The UI text expression.
 * @returns The parts, in order.
 */
function flattenUiText(node: Node): UiTextPart[] {
  switch (node.type) {
    case 'BinaryExpression': {
      return node.operator === '+'
        ? [...flattenUiText(node.left), ...flattenUiText(node.right)]
        : [{ kind: 'expression', node }];
    }
    case 'Literal': {
      return typeof node.value === 'string'
        ? [{ kind: 'text', node, text: node.value }]
        : [{ kind: 'expression', node }];
    }
    case 'TemplateLiteral': {
      const parts: UiTextPart[] = [];
      for (const [index, quasi] of node.quasis.entries()) {
        parts.push({ kind: 'text', node: quasi, text: quasi.value.raw });
        const expression = node.expressions[index];
        if (expression) {
          parts.push({ kind: 'expression', node: expression });
        }
      }
      return parts;
    }
    default: {
      return [{ kind: 'expression', node }];
    }
  }
}

/**
 * Reads the name a call is made by: the function's name, or the method's for a member call.
 *
 * @param node - The call.
 * @returns The name, or `null` for a computed or otherwise unnamed callee.
 */
function getCalleeName(node: CallExpression): null | string {
  if (node.callee.type === 'Identifier') {
    return node.callee.name;
  }

  return node.callee.type === 'MemberExpression' && !node.callee.computed && node.callee.property.type === 'Identifier'
    ? node.callee.property.name
    : null;
}

/**
 * Reads the name of an object property key written as an identifier or a string literal.
 *
 * @param key - The key.
 * @returns The name, or `null` for any other key.
 */
function getKeyName(key: Node): null | string {
  if (key.type === 'Identifier') {
    return key.name;
  }

  return key.type === 'Literal' && typeof key.value === 'string' ? key.value : null;
}

/**
 * Finds the call made by the statement right before the statement a call stands in.
 *
 * @param node - The call, which must be a whole expression statement.
 * @returns The previous statement's call, or `null` when there is none.
 */
function getPreviousStatementCall(node: CallExpression): CallExpression | null {
  const statement = (node as Rule.Node).parent as Node | null;
  if (statement?.type !== 'ExpressionStatement') {
    return null;
  }

  const block = (statement as Rule.Node).parent as Node | null;
  if (block?.type !== 'BlockStatement' && block?.type !== 'Program') {
    return null;
  }

  const index = block.body.indexOf(statement);
  const previousStatement = block.body[index - 1];
  if (previousStatement?.type !== 'ExpressionStatement') {
    return null;
  }

  return previousStatement.expression.type === 'CallExpression' ? previousStatement.expression : null;
}

/**
 * Reads the last name of an identifier, a property access or a call: `name` for `command.name`, `findCommand` for
 * `findCommand(id)`.
 *
 * @param node - The expression.
 * @returns The name, or `null` for any other expression or a computed property.
 */
function getTrailingName(node: Node): null | string {
  switch (node.type) {
    case 'CallExpression': {
      return getCalleeName(node);
    }
    case 'Identifier': {
      return node.name;
    }
    case 'MemberExpression': {
      return !node.computed && node.property.type === 'Identifier' ? node.property.name : null;
    }
    default: {
      return null;
    }
  }
}

/**
 * Tells whether a `createEl` tag argument is a static bold tag name.
 *
 * @param argument - The first argument of the call.
 * @returns Whether it is `'b'` or `'strong'`.
 */
function isBoldTag(argument: Expression | SpreadElement | undefined): boolean {
  return argument?.type === 'Literal' && typeof argument.value === 'string' && BOLD_TAG_NAMES.has(argument.value);
}

/**
 * Tells whether an expression holds a command's name: `command.name`, `command?.name`, `findCommand(id)?.name`, or a
 * name such as `commandName` or `OPEN_DEMO_VAULT_COMMAND_NAME`.
 *
 * @param node - The expression.
 * @returns Whether it holds a command name.
 */
function isCommandNameExpression(node: Node): boolean {
  const expression = node.type === 'ChainExpression' ? node.expression : node;
  const name = getTrailingName(expression);
  if (name === null || expression.type === 'CallExpression') {
    return false;
  }

  if (COMMAND_NAME_IDENTIFIER_REGEXP.test(name)) {
    return true;
  }

  if (name !== 'name' || expression.type !== 'MemberExpression') {
    return false;
  }

  const objectName = getTrailingName(expression.object);
  if (objectName === null) {
    return false;
  }

  return expression.object.type === 'CallExpression'
    ? COMMAND_GETTER_NAME_REGEXP.test(objectName)
    : COMMAND_OBJECT_IDENTIFIER_REGEXP.test(objectName);
}

/**
 * Tells whether an expression holds an id, such as a command id, which is not a display name.
 *
 * @param node - The expression.
 * @returns Whether its name ends like `commandId`, `COMMAND_ID` or is `id`.
 */
function isIdExpression(node: Node): boolean {
  const name = getTrailingName(node.type === 'ChainExpression' ? node.expression : node);
  return name !== null && ID_IDENTIFIER_REGEXP.test(name);
}
