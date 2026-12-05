/**
 * @file
 *
 * ESLint rule: no-local-obsidian-internals
 *
 * Reports every member a `declare module 'obsidian'` augmentation adds to Obsidian's types.
 *
 * Obsidian's internal (undocumented) API is typed in `obsidian-typings`, where each member is checked against the
 * shipped `app.js` on every release that has it. A local augmentation is a second, unchecked copy of the same
 * claim: it drifts from what Obsidian actually ships, and when `obsidian-typings` gains the member the two
 * declarations merge silently, or clash. The fix for a member `obsidian-typings` lacks or declares wrongly goes
 * into `obsidian-typings`, and the consumer imports it from there.
 *
 * One shape is exempt: an overload of `on`, `off`, `trigger` or `tryTrigger` whose first parameter is a
 * string-literal type, or a union of them. That is how a plugin types its OWN custom events on `Workspace` or
 * another `Events` subclass, so it describes the plugin's code rather than Obsidian's. A name typed through an
 * alias (`name: MyEventName`) is recognized only when the file is linted with type information, which the shared
 * configuration always has.
 *
 * Only the module named exactly `obsidian` is read. A `declare module 'obsidian-typings'` augmentation of
 * `PluginsPluginsRecord` is `obsidian-typings`' designed extension point for third-party plugin types, and is
 * not reported.
 *
 * It also reports a cast of a class imported as a value from `obsidian` to a constructor type written in the file:
 * `castTo<new (app: App, value: string) => LinkValue>(LinkValue)`, `LinkValue as unknown as LinkValueConstructor`.
 * Such a cast spells the hidden constructor of an Obsidian class on the spot, which `obsidian-typings` already types
 * and exposes through its `get<Name>Constructor()` helpers. The target type counts as a constructor type when it is
 * a `new (...) => T` type, a type literal with a construct signature, an intersection holding one, or a reference to
 * a type alias or interface declared in the same file that is one of those. A type imported from elsewhere, such as
 * `obsidian-typings`' own constructor types, is not reported.
 *
 * Not attempted: a local interface or an inline cast that spells any other internal shape cannot be told apart from
 * a repository's own types mechanically, so those are left to review.
 */
import type {
  ParserServices,
  TSESTree
} from '@typescript-eslint/utils';
import type { Rule } from 'eslint';
import type { TypeNode } from 'typescript';

import { toTSESTreeNode } from '@mnaoumov/typescript-dev-toolkit/linters/eslint-rules/ts-estree-node';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import {
  AST_NODE_TYPES,
  TSESLint
} from '@typescript-eslint/utils';

/**
Message ID reported for a member a `declare module 'obsidian'` augmentation adds.
 */
export const MESSAGE_ID = 'noLocalObsidianInternals';

/**
Message ID reported for a cast of an imported Obsidian class to a locally written constructor type.
 */
export const CONSTRUCTOR_CAST_MESSAGE_ID = 'noLocalObsidianConstructorCast';

/**
The name of the cast helper whose type argument is read.
 */
const CAST_TO_NAME = 'castTo';

/**
 * A scope of the ESLint scope manager, as `typescript-eslint` types it.
 */
type Scope = TSESLint.Scope.Scope;

/**
The module name whose augmentations are reported.
 */
const OBSIDIAN_MODULE_NAME = 'obsidian';

/**
The `Events` methods a custom-event overload may be declared on.
 */
const EVENT_METHOD_NAMES = new Set(['off', 'on', 'trigger', 'tryTrigger']);

/**
 * Checks whether a type is a string-literal type, or a union made only of them.
 */
type StringLiteralTypeCheck = (typeNode: TSESTree.TypeNode) => boolean;

/**
 * ESLint rule disallowing locally declared Obsidian internals in a `declare module 'obsidian'` augmentation.
 */
export const noLocalObsidianInternals: Rule.RuleModule = {
  create(context) {
    return {
      'CallExpression'(node: Rule.Node): void {
        const callNode = toTSESTreeNode(node) as TSESTree.CallExpression;
        if (!isCastToCallee(callNode.callee)) {
          return;
        }

        const typeArgument = callNode.typeArguments?.params[0];
        const argument = callNode.arguments[0];
        if (typeArgument && argument) {
          reportConstructorCast(context, node, argument, typeArgument);
        }
      },
      'TSAsExpression, TSTypeAssertion'(node: Rule.Node): void {
        const castNode = toTSESTreeNode(node) as TSESTree.TSAsExpression | TSESTree.TSTypeAssertion;
        reportConstructorCast(context, node, unwrapLooseCasts(castNode.expression), castNode.typeAnnotation);
      },
      'TSModuleDeclaration'(node: Rule.Node): void {
        const moduleNode = toTSESTreeNode(node) as TSESTree.TSModuleDeclaration;

        if (moduleNode.id.type !== AST_NODE_TYPES.Literal || moduleNode.id.value !== OBSIDIAN_MODULE_NAME || !moduleNode.body) {
          return;
        }

        const isStringLiteralType = createStringLiteralTypeCheck(context);

        for (const statement of moduleNode.body.body) {
          for (const reported of collectReportedNodes(statement, isStringLiteralType)) {
            context.report({
              data: { name: describeNode(reported) },
              loc: reported.loc,
              messageId: MESSAGE_ID
            });
          }
        }
      }
    };
  },
  meta: {
    docs: {
      description: 'Disallow declaring Obsidian internals locally in a `declare module \'obsidian\'` augmentation or a cast of an Obsidian class to a local constructor type'
    },
    messages: {
      [CONSTRUCTOR_CAST_MESSAGE_ID]: '`{{ name }}` is cast to a constructor type written locally. Use `get{{ name }}Constructor()` from `obsidian-typings/implementations` instead, adding it there first if it is missing or wrong.',
      [MESSAGE_ID]: '`{{ name }}` declares Obsidian API locally. Import it from `obsidian-typings` instead, adding it there first if it is missing or wrong. Only a custom-event overload of `on` / `off` / `trigger` / `tryTrigger` may stay here.'
    },
    schema: [],
    type: 'problem'
  }
};

/**
 * Collects the nodes to report for one statement of a `declare module 'obsidian'` block.
 *
 * An interface is reported member by member, so a custom-event overload can sit beside a reported member, and its
 * `extends` clause is reported too, since that bolts members on as surely as declaring them. Any other statement
 * (a class, a function, a type alias, a variable) is reported whole.
 *
 * @param statement - A statement of the module block.
 * @param isStringLiteralType - The check of whether a type is a string-literal type or a union of them.
 * @returns The nodes to report.
 */
function collectReportedNodes(statement: TSESTree.ProgramStatement, isStringLiteralType: StringLiteralTypeCheck): TSESTree.Node[] {
  const declaration = statement.type === AST_NODE_TYPES.ExportNamedDeclaration && statement.declaration ? statement.declaration : statement;

  if (declaration.type !== AST_NODE_TYPES.TSInterfaceDeclaration) {
    return [declaration];
  }

  return [
    ...declaration.extends,
    ...declaration.body.body.filter((member) => !isCustomEventOverload(member, isStringLiteralType))
  ];
}

/**
 * Creates the check of whether a type is a string-literal type, or a union made only of them.
 *
 * A type written out as literals (`'my-event' | 'other-event'`) is recognized from the syntax alone. A type reached
 * through an alias (`name: MyEventName`) needs the type checker, so it is recognized only when the file is linted
 * with type information, and reported otherwise.
 *
 * @param context - The rule context.
 * @returns The check.
 */
function createStringLiteralTypeCheck(context: Rule.RuleContext): StringLiteralTypeCheck {
  const services = context.sourceCode.parserServices as ParserServices;
  const checker = services.program?.getTypeChecker() ?? null;

  return isStringLiteralType;

  function isStringLiteralType(typeNode: TSESTree.TypeNode): boolean {
    if (typeNode.type === AST_NODE_TYPES.TSUnionType) {
      return typeNode.types.every((member) => isStringLiteralType(member));
    }

    if (typeNode.type === AST_NODE_TYPES.TSLiteralType) {
      return typeNode.literal.type === AST_NODE_TYPES.Literal && typeof typeNode.literal.value === 'string';
    }

    if (!checker) {
      return false;
    }

    const type = checker.getTypeFromTypeNode(services.esTreeNodeToTSNodeMap.get(typeNode) as TypeNode);
    return type.isUnion() ? type.types.every((member) => member.isStringLiteral()) : type.isStringLiteral();
  }
}

/**
 * Names a reported node for the message.
 *
 * @param node - The reported node.
 * @returns The name to show.
 */
function describeNode(node: TSESTree.Node): string {
  switch (node.type) {
    case AST_NODE_TYPES.ClassDeclaration:
    case AST_NODE_TYPES.FunctionDeclaration:
    case AST_NODE_TYPES.TSDeclareFunction:
    case AST_NODE_TYPES.TSEnumDeclaration:
    case AST_NODE_TYPES.TSModuleDeclaration:
    case AST_NODE_TYPES.TSTypeAliasDeclaration: {
      return node.id?.type === AST_NODE_TYPES.Identifier ? node.id.name : node.type;
    }
    case AST_NODE_TYPES.TSInterfaceHeritage: {
      return node.expression.type === AST_NODE_TYPES.Identifier ? `extends ${node.expression.name}` : 'extends';
    }
    case AST_NODE_TYPES.TSMethodSignature:
    case AST_NODE_TYPES.TSPropertySignature: {
      return readKeyName(node.key) ?? node.type;
    }
    default: {
      return node.type;
    }
  }
}

/**
 * Finds the variable a name resolves to from a scope, walking out to the enclosing scopes.
 *
 * @param initialScope - The scope to start from.
 * @param name - The name to resolve.
 * @returns The variable, or `null` when the name is not declared in the file.
 */
function findVariable(initialScope: null | Scope, name: string): null | TSESLint.Scope.Variable {
  let scope = initialScope;
  while (scope) {
    const variable = scope.set.get(name);
    if (variable) {
      return variable;
    }
    scope = scope.upper;
  }
  return null;
}

/**
 * Checks whether a callee is the `castTo` helper, called bare or as a member.
 *
 * @param callee - The callee of a call.
 * @returns `true` for `castTo(...)` and `<object>.castTo(...)`.
 */
function isCastToCallee(callee: TSESTree.Expression): boolean {
  return callee.type === AST_NODE_TYPES.Identifier ? callee.name === CAST_TO_NAME : callee.type === AST_NODE_TYPES.MemberExpression && !callee.computed && callee.property.type === AST_NODE_TYPES.Identifier
    && callee.property.name === CAST_TO_NAME;
}

/**
 * Checks whether an interface member is a custom-event overload: an `on` / `off` / `trigger` / `tryTrigger` method
 * whose first parameter is typed as a string-literal type or a union of them.
 *
 * @param member - The interface member.
 * @param isStringLiteralType - The check of whether a type is a string-literal type or a union of them.
 * @returns `true` when the member is exempt.
 */
function isCustomEventOverload(member: TSESTree.TypeElement, isStringLiteralType: StringLiteralTypeCheck): boolean {
  if (member.type !== AST_NODE_TYPES.TSMethodSignature) {
    return false;
  }

  const name = readKeyName(member.key);
  if (name === null || !EVENT_METHOD_NAMES.has(name)) {
    return false;
  }

  const firstParameter = member.params[0];
  return firstParameter?.type === AST_NODE_TYPES.Identifier && firstParameter.typeAnnotation !== undefined
    && isStringLiteralType(firstParameter.typeAnnotation.typeAnnotation);
}

/**
 * Checks whether a type is a constructor type written in the file: a `new (...) => T` type, a type literal with a
 * construct signature, an intersection holding one, or a reference to a type alias or interface of the file that is
 * one of those.
 *
 * @param scope - The scope the type is written in.
 * @param typeNode - The type.
 * @param visitedNames - The alias and interface names already followed, which stops a recursive alias.
 * @returns `true` when the type is a locally written constructor type.
 */
function isLocalConstructorType(scope: Scope, typeNode: TSESTree.TypeNode, visitedNames: Set<string>): boolean {
  switch (typeNode.type) {
    case AST_NODE_TYPES.TSConstructorType: {
      return true;
    }
    case AST_NODE_TYPES.TSIntersectionType: {
      return typeNode.types.some((member) => isLocalConstructorType(scope, member, visitedNames));
    }
    case AST_NODE_TYPES.TSTypeLiteral: {
      return typeNode.members.some((member) => member.type === AST_NODE_TYPES.TSConstructSignatureDeclaration);
    }
    case AST_NODE_TYPES.TSTypeReference: {
      return typeNode.typeName.type === AST_NODE_TYPES.Identifier && isLocalConstructorTypeName(scope, typeNode.typeName.name, visitedNames);
    }
    default: {
      return false;
    }
  }
}

/**
 * Checks whether a type name resolves to a type alias or interface of the file that is a constructor type.
 *
 * @param scope - The scope the name is written in.
 * @param name - The type name.
 * @param visitedNames - The alias and interface names already followed.
 * @returns `true` when the name is a locally declared constructor type.
 */
function isLocalConstructorTypeName(scope: Scope, name: string, visitedNames: Set<string>): boolean {
  if (visitedNames.has(name)) {
    return false;
  }
  visitedNames.add(name);

  const variable = findVariable(scope, name);
  if (!variable) {
    return false;
  }

  return variable.defs.some((definition) => {
    const node = definition.node;
    return node.type === AST_NODE_TYPES.TSTypeAliasDeclaration ? isLocalConstructorType(scope, node.typeAnnotation, visitedNames) : node.type === AST_NODE_TYPES.TSInterfaceDeclaration
      && node.body.body.some((member) => member.type === AST_NODE_TYPES.TSConstructSignatureDeclaration);
  });
}

/**
 * Reads the name of a member key written as an identifier or a string literal.
 *
 * @param key - The member key.
 * @returns The name, or `null` for a computed key.
 */
function readKeyName(key: TSESTree.PropertyName): null | string {
  if (key.type === AST_NODE_TYPES.Identifier) {
    return key.name;
  }

  return key.type === AST_NODE_TYPES.Literal && typeof key.value === 'string' ? key.value : null;
}

/**
 * Reads the name an expression imports from `obsidian` as a value: an identifier bound by a named value import, or
 * a member of a namespace import.
 *
 * @param scope - The scope the expression is written in.
 * @param expression - The cast expression.
 * @returns The name exported by `obsidian`, or `null` when the expression is not such an import.
 */
function readObsidianValueImportName(scope: Scope, expression: TSESTree.Expression): null | string {
  if (expression.type === AST_NODE_TYPES.Identifier) {
    const specifier = readObsidianValueImportSpecifier(scope, expression.name);
    if (specifier?.type !== AST_NODE_TYPES.ImportSpecifier || specifier.importKind === 'type') {
      return null;
    }

    return specifier.imported.type === AST_NODE_TYPES.Identifier ? specifier.imported.name : specifier.imported.value;
  }

  if (
    expression.type !== AST_NODE_TYPES.MemberExpression
    || expression.computed
    || expression.object.type !== AST_NODE_TYPES.Identifier
    || expression.property.type !== AST_NODE_TYPES.Identifier
  ) {
    return null;
  }

  const specifier = readObsidianValueImportSpecifier(scope, expression.object.name);
  return specifier?.type === AST_NODE_TYPES.ImportNamespaceSpecifier ? expression.property.name : null;
}

/**
 * Reads the import clause that binds a name, when the name is bound by a value import from `obsidian`.
 *
 * @param scope - The scope the name is written in.
 * @param name - The local name.
 * @returns The import clause, or `null` when the name is bound otherwise.
 */
function readObsidianValueImportSpecifier(scope: Scope, name: string): null | TSESTree.ImportClause {
  const definition = findVariable(scope, name)?.defs[0];
  if (definition?.type !== TSESLint.Scope.DefinitionType.ImportBinding) {
    return null;
  }

  const declaration = definition.parent;
  const isObsidianValueImport = declaration.type === AST_NODE_TYPES.ImportDeclaration && declaration.importKind !== 'type'
    && declaration.source.value === OBSIDIAN_MODULE_NAME;
  return isObsidianValueImport ? definition.node as TSESTree.ImportClause : null;
}

/**
 * Reports a cast of a class imported from `obsidian` to a locally written constructor type.
 *
 * @param context - The rule context.
 * @param node - The cast node to report.
 * @param expression - The expression being cast.
 * @param typeNode - The type it is cast to.
 */
function reportConstructorCast(context: Rule.RuleContext, node: Rule.Node, expression: TSESTree.Node, typeNode: TSESTree.TypeNode): void {
  if (expression.type === AST_NODE_TYPES.SpreadElement) {
    return;
  }

  const scope = castTo<Scope>(context.sourceCode.getScope(node));
  const name = readObsidianValueImportName(scope, unwrapLooseCasts(expression as TSESTree.Expression));
  if (name === null || !isLocalConstructorType(scope, typeNode, new Set())) {
    return;
  }

  context.report({
    data: { name },
    messageId: CONSTRUCTOR_CAST_MESSAGE_ID,
    node
  });
}

/**
 * Strips the `as unknown` / `as any` steps a double cast goes through.
 *
 * @param expression - The cast expression.
 * @returns The expression under every `as unknown` / `as any` step.
 */
function unwrapLooseCasts(expression: TSESTree.Expression): TSESTree.Expression {
  let current = expression;
  while (
    (current.type === AST_NODE_TYPES.TSAsExpression || current.type === AST_NODE_TYPES.TSTypeAssertion)
    && (current.typeAnnotation.type === AST_NODE_TYPES.TSUnknownKeyword || current.typeAnnotation.type === AST_NODE_TYPES.TSAnyKeyword)
  ) {
    current = current.expression;
  }
  return current;
}
