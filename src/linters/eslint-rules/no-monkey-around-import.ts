/**
 * @file
 *
 * ESLint rule: no-monkey-around-import
 *
 * Reports plugin source that loads `monkey-around` directly: a value import, a re-export, a static `import()` or a
 * `require()` of `monkey-around` or one of its subpaths. `@mnaoumov/obsidian-lib` wraps it in `MonkeyAroundComponent`,
 * which removes a patch when its component unloads, and `patchMethod`, which removes it when a `using` scope ends.
 * Calling `around` directly leaves the uninstaller to the caller, and a forgotten one keeps the patch alive after the
 * plugin is disabled. A type-only import emits nothing, so it is allowed. Tests are not linted by it.
 *
 * A dedicated rule rather than a `no-restricted-imports` entry: ESLint replaces a rule's options wholesale, so a
 * consumer setting its own `no-restricted-imports` would silently drop the ban.
 */

import type { Rule } from 'eslint';
import type {
  CallExpression,
  ExportAllDeclaration,
  ExportNamedDeclaration,
  Expression,
  ImportDeclaration,
  ImportExpression,
  Node
} from 'estree';

/**
 * Message ID reported for a direct load of `monkey-around`.
 */
export const MESSAGE_ID = 'noMonkeyAroundImport';

const MONKEY_AROUND_PACKAGE_NAME = 'monkey-around';

interface TypeScriptKinds {
  readonly exportKind?: string;
  readonly importKind?: string;
}

/**
 * ESLint rule forbidding a direct load of `monkey-around` in plugin source.
 */
export const noMonkeyAroundImport: Rule.RuleModule = {
  create(context) {
    function check(node: Node, source: Expression | null | undefined): void {
      const specifier = source ? getStaticSpecifier(source) : null;
      if (specifier === null || !isMonkeyAroundSpecifier(specifier)) {
        return;
      }
      context.report({
        data: { specifier },
        messageId: MESSAGE_ID,
        node
      });
    }

    return {
      CallExpression(node: CallExpression): void {
        if (node.callee.type !== 'Identifier' || node.callee.name !== 'require') {
          return;
        }
        const [firstArgument] = node.arguments;
        if (firstArgument?.type !== 'SpreadElement') {
          check(node, firstArgument);
        }
      },
      ExportAllDeclaration(node: ExportAllDeclaration): void {
        if (!isTypeOnly(node)) {
          check(node, node.source);
        }
      },
      ExportNamedDeclaration(node: ExportNamedDeclaration): void {
        if (!isTypeOnly(node)) {
          check(node, node.source);
        }
      },
      ImportDeclaration(node: ImportDeclaration): void {
        const isEveryNamedSpecifierTypeOnly = node.specifiers.length > 0
          && node.specifiers.every((specifier) => isTypeOnly(specifier));
        if (!isTypeOnly(node) && !isEveryNamedSpecifierTypeOnly) {
          check(node, node.source);
        }
      },
      ImportExpression(node: ImportExpression): void {
        check(node, node.source);
      }
    };
  },
  meta: {
    docs: {
      description: 'Forbid loading `monkey-around` directly; patch through `MonkeyAroundComponent` or `patchMethod` from `@mnaoumov/obsidian-lib`'
    },
    messages: {
      [MESSAGE_ID]: 'Do not load `{{specifier}}` directly: a patch made with its `around` stays until the caller uninstalls it. Use `MonkeyAroundComponent` (removed when the component unloads) or `patchMethod` (removed when its `using` scope ends) from `@mnaoumov/obsidian-lib/components/monkey-around-component`.'
    },
    schema: [],
    type: 'problem'
  }
};

/**
 * Reads the specifier of an import source when it is static.
 *
 * @param source - The source expression.
 * @returns The specifier, or `null` when it is computed.
 */
function getStaticSpecifier(source: Expression): null | string {
  switch (source.type) {
    case 'Literal': {
      return typeof source.value === 'string' ? source.value : null;
    }
    case 'TemplateLiteral': {
      return source.expressions.length === 0 ? source.quasis.map((quasi) => quasi.value.cooked).join('') : null;
    }
    default: {
      return null;
    }
  }
}

/**
 * Checks whether a specifier names `monkey-around` or one of its subpaths.
 *
 * @param specifier - The import specifier.
 * @returns Whether it loads `monkey-around`.
 */
function isMonkeyAroundSpecifier(specifier: string): boolean {
  return specifier === MONKEY_AROUND_PACKAGE_NAME || specifier.startsWith(`${MONKEY_AROUND_PACKAGE_NAME}/`);
}

/**
 * Checks whether a TypeScript import or export node is type-only.
 *
 * @param node - The node, which carries `importKind` / `exportKind` under the TypeScript parser.
 * @returns Whether it emits nothing.
 */
function isTypeOnly(node: object): boolean {
  const kinds = node as TypeScriptKinds;
  return kinds.importKind === 'type' || kinds.exportKind === 'type';
}
