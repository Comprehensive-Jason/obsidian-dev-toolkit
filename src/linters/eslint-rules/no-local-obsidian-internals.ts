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
 * And it reports each member a local shape adds to an Obsidian type, the same claim written without an augmentation:
 *
 * - a local interface extending an Obsidian type: `interface NoticePrototype extends Notice { setAutoHide(): void }`;
 * - an intersection of an Obsidian type with a type literal, wherever it is written: `App & { plugins: ... }`;
 * - a cast of a value whose type Obsidian declares to an object type spelled on the spot:
 *   `notice as unknown as { setAutoHide(): void }`, `castTo<{ ... }>(notice)`, or a cast to a type alias or interface
 *   of the file that is a type literal.
 *
 * A base counts as an Obsidian type when it names an import from `obsidian` or `obsidian-typings`. A member counts as
 * internal unless the public `obsidian.d.ts` declares it on the base: one only `obsidian-typings` declares is a
 * restated, unchecked copy of its claim, as `NoticePrototype extends Notice { setAutoHide }` was once
 * `obsidian-typings` declared `setAutoHide`, while restating a public member only narrows its type
 * (`LoadedWorkspaceLeaf<T> extends WorkspaceLeaf { view: T }`). With type information an interface or an intersection
 * is checked only when its base is an Obsidian CLASS: an Obsidian data interface (`CachedMetadata`,
 * `FrontmatterLinkCache`, `RequestUrlParam`) is what a repository builds its own types from, and the first fleet scan
 * found mostly a repository's own types extending one. A cast needs type information to see where the value's type is
 * declared, so it is checked only with it, for any Obsidian-declared type. Without type information every member is
 * reported. A custom-event overload is exempt here too, and so is
 * `Plugin` as the base: `Plugin & { api: ... }` is how a third-party plugin's instance is typed, which describes that
 * plugin rather than Obsidian.
 *
 * Not attempted: a local interface that extends nothing, a cast of a value whose type Obsidian does not declare, and a
 * `Reflect.get` of a member the types lack cannot be told apart from a repository's own code mechanically, so those
 * are left to review.
 */
import type {
  ParserServices,
  TSESTree
} from '@typescript-eslint/utils';
import type { Rule } from 'eslint';
import type {
  Type,
  TypeChecker,
  TypeNode
} from 'typescript';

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
Message ID reported for a member a local interface, intersection or cast adds to an Obsidian type.
 */
export const ADDED_MEMBER_MESSAGE_ID = 'noLocalObsidianAddedMember';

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
The modules whose imported types count as Obsidian types a local shape may not add members to.
 */
const OBSIDIAN_TYPE_MODULE_NAMES = new Set([OBSIDIAN_MODULE_NAME, 'obsidian-typings']);

/**
Matches a declaration file of `obsidian` or `obsidian-typings`, where an Obsidian type is declared.
 */
const OBSIDIAN_DECLARATION_FILE_REG_EXP = /[\\/]node_modules[\\/](?:obsidian|obsidian-typings|@obsidian-typings[\\/][^\\/]+)[\\/]/u;

/**
Matches the public `obsidian.d.ts` package, whose members are Obsidian's documented API.
 */
const PUBLIC_OBSIDIAN_DECLARATION_FILE_REG_EXP = /[\\/]node_modules[\\/]obsidian[\\/]/u;

/**
The prefix TypeScript gives the symbol of an anonymous type, such as `__type` and `__object`.
 */
const ANONYMOUS_SYMBOL_NAME_PREFIX = '__';

/**
The Obsidian type a third-party plugin's instance type is written against, which is not reported as a base.
 */
const PLUGIN_TYPE_NAME = 'Plugin';

/**
The `Events` methods a custom-event overload may be declared on.
 */
const EVENT_METHOD_NAMES = new Set(['off', 'on', 'trigger', 'tryTrigger']);

/**
 * An Obsidian type a local shape adds members to.
 */
interface ObsidianBase {
  /**
   * The name of the Obsidian type.
   */
  readonly name: string;

  /**
   * The type whose members are not reported, or `null` to report every member.
   */
  readonly type: null | Type;
}

/**
 * Checks whether a type is a string-literal type, or a union made only of them.
 */
type StringLiteralTypeCheck = (typeNode: TSESTree.TypeNode) => boolean;

/**
 * The type information of a linted file.
 */
interface TypeServices {
  /**
   * The type checker.
   */
  readonly checker: TypeChecker;

  /**
   * The parser services that map an ESTree node to its TypeScript node.
   */
  readonly services: ParserServices;
}

/**
 * ESLint rule disallowing locally declared Obsidian internals.
 */
export const noLocalObsidianInternals: Rule.RuleModule = {
  create(context) {
    const typeServices = readTypeServices(context);
    const isStringLiteralType = createStringLiteralTypeCheck(typeServices);

    return {
      'CallExpression'(node: Rule.Node): void {
        const callNode = toTSESTreeNode(node) as TSESTree.CallExpression;
        if (!isCastToCallee(callNode.callee)) {
          return;
        }

        const typeArgument = callNode.typeArguments?.params[0];
        const argument = callNode.arguments[0];
        if (!typeArgument || !argument || argument.type === AST_NODE_TYPES.SpreadElement) {
          return;
        }

        reportConstructorCast(context, node, argument, typeArgument);
        reportAddedMembersCast({ context, expression: argument, isStringLiteralType, node, typeNode: typeArgument, typeServices });
      },
      'TSAsExpression, TSTypeAssertion'(node: Rule.Node): void {
        const castNode = toTSESTreeNode(node) as TSESTree.TSAsExpression | TSESTree.TSTypeAssertion;
        reportConstructorCast(context, node, unwrapLooseCasts(castNode.expression), castNode.typeAnnotation);
        reportAddedMembersCast({ context, expression: castNode.expression, isStringLiteralType, node, typeNode: castNode.typeAnnotation, typeServices });
      },
      'TSInterfaceDeclaration'(node: Rule.Node): void {
        const interfaceNode = toTSESTreeNode(node) as TSESTree.TSInterfaceDeclaration;
        if (isInsideObsidianAugmentation(interfaceNode)) {
          return;
        }

        const scope = castTo<Scope>(context.sourceCode.getScope(node));
        const bases = interfaceNode.extends.flatMap((heritage) => readObsidianBases(scope, typeServices, heritage.expression, heritage));
        reportAddedMembers(context, isStringLiteralType, bases, interfaceNode.body.body);
      },
      'TSIntersectionType'(node: Rule.Node): void {
        const intersectionNode = toTSESTreeNode(node) as TSESTree.TSIntersectionType;
        if (isInsideObsidianAugmentation(intersectionNode)) {
          return;
        }

        const scope = castTo<Scope>(context.sourceCode.getScope(node));
        const bases = intersectionNode.types.flatMap((member) => member.type === AST_NODE_TYPES.TSTypeReference ? readObsidianBases(scope, typeServices, member.typeName, member) : []);
        const members = intersectionNode.types.flatMap((member) => member.type === AST_NODE_TYPES.TSTypeLiteral ? member.members : []);
        reportAddedMembers(context, isStringLiteralType, bases, members);
      },
      'TSModuleDeclaration'(node: Rule.Node): void {
        const moduleNode = toTSESTreeNode(node) as TSESTree.TSModuleDeclaration;

        if (!isObsidianAugmentation(moduleNode) || !moduleNode.body) {
          return;
        }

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
      description: 'Disallow declaring Obsidian internals locally: in a `declare module \'obsidian\'` augmentation, as members a local interface, intersection or cast adds to an Obsidian type, or as a cast of an Obsidian class to a local constructor type'
    },
    messages: {
      [ADDED_MEMBER_MESSAGE_ID]: '`{{ name }}` is declared on Obsidian\'s `{{ base }}` locally. Import a type that declares it from `obsidian-typings` instead, adding it there first if it is missing or wrong.',
      [CONSTRUCTOR_CAST_MESSAGE_ID]: '`{{ name }}` is cast to a constructor type written locally. Use `get{{ name }}Constructor()` from `obsidian-typings/implementations` instead, adding it there first if it is missing or wrong.',
      [MESSAGE_ID]: '`{{ name }}` declares Obsidian API locally. Import it from `obsidian-typings` instead, adding it there first if it is missing or wrong. Only a custom-event overload of `on` / `off` / `trigger` / `tryTrigger` may stay here.'
    },
    schema: [],
    type: 'problem'
  }
};

/**
 * The parameters of {@link reportAddedMembersCast}.
 */
interface ReportAddedMembersCastParams {
  /**
   * The rule context.
   */
  readonly context: Rule.RuleContext;

  /**
   * The expression being cast.
   */
  readonly expression: TSESTree.Expression;

  /**
   * The check of whether a type is a string-literal type or a union of them.
   */
  readonly isStringLiteralType: StringLiteralTypeCheck;

  /**
   * The cast node.
   */
  readonly node: Rule.Node;

  /**
   * The type the expression is cast to.
   */
  readonly typeNode: TSESTree.TypeNode;

  /**
   * The type information, or `null` when the file is linted without it.
   */
  readonly typeServices: null | TypeServices;
}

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
 * @param typeServices - The type information, or `null` when the file is linted without it.
 * @returns The check.
 */
function createStringLiteralTypeCheck(typeServices: null | TypeServices): StringLiteralTypeCheck {
  return isStringLiteralType;

  function isStringLiteralType(typeNode: TSESTree.TypeNode): boolean {
    if (typeNode.type === AST_NODE_TYPES.TSUnionType) {
      return typeNode.types.every((member) => isStringLiteralType(member));
    }

    if (typeNode.type === AST_NODE_TYPES.TSLiteralType) {
      return typeNode.literal.type === AST_NODE_TYPES.Literal && typeof typeNode.literal.value === 'string';
    }

    if (!typeServices) {
      return false;
    }

    const type = typeServices.checker.getTypeFromTypeNode(typeServices.services.esTreeNodeToTSNodeMap.get(typeNode) as TypeNode);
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
 * Checks whether a node sits inside a `declare module 'obsidian'` block, whose statements are reported whole.
 *
 * @param node - The node.
 * @returns `true` inside such a block.
 */
function isInsideObsidianAugmentation(node: TSESTree.Node): boolean {
  for (let current = node.parent; current; current = current.parent) {
    if (current.type === AST_NODE_TYPES.TSModuleDeclaration && isObsidianAugmentation(current)) {
      return true;
    }
  }
  return false;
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
 * Checks whether a module declaration is a `declare module 'obsidian'` augmentation.
 *
 * @param node - The module declaration.
 * @returns `true` for an augmentation of the module named exactly `obsidian`.
 */
function isObsidianAugmentation(node: TSESTree.TSModuleDeclaration): boolean {
  return node.id.type === AST_NODE_TYPES.Literal && node.id.value === OBSIDIAN_MODULE_NAME;
}

/**
 * Checks whether the public `obsidian.d.ts` declares a member on a type. A member only `obsidian-typings` declares is
 * Obsidian's internal API, and so is one nothing declares.
 *
 * @param type - The Obsidian type.
 * @param memberName - The member name.
 * @returns `true` when the public API declares the member.
 */
function isPublicObsidianMember(type: Type, memberName: string): boolean {
  const declarations = type.getProperty(memberName)?.getDeclarations() ?? [];
  return declarations.some((declaration) => PUBLIC_OBSIDIAN_DECLARATION_FILE_REG_EXP.test(declaration.getSourceFile().fileName));
}

/**
 * Reads the members a cast's target type spells on the spot: a type literal, the type literals of an intersection, or
 * a type alias or interface of the file that is one of those, followed through aliases.
 *
 * @param scope - The scope the type is written in.
 * @param typeNode - The target type.
 * @param visitedNames - The alias and interface names already followed, which stops a recursive alias.
 * @returns The members, or an empty list for any other type.
 */
function readCastTargetMembers(scope: Scope, typeNode: TSESTree.TypeNode, visitedNames: Set<string>): TSESTree.TypeElement[] {
  switch (typeNode.type) {
    case AST_NODE_TYPES.TSIntersectionType: {
      // An intersection with an Obsidian type is reported where it is written, against that type.
      const hasObsidianBase = typeNode.types.some((member) => member.type === AST_NODE_TYPES.TSTypeReference && readObsidianTypeName(scope, member.typeName) !== null);
      return hasObsidianBase ? [] : typeNode.types.flatMap((member) => readCastTargetMembers(scope, member, visitedNames));
    }
    case AST_NODE_TYPES.TSTypeLiteral: {
      return typeNode.members;
    }
    case AST_NODE_TYPES.TSTypeReference: {
      if (typeNode.typeName.type !== AST_NODE_TYPES.Identifier || typeNode.typeArguments || visitedNames.has(typeNode.typeName.name)) {
        return [];
      }
      visitedNames.add(typeNode.typeName.name);

      return (findVariable(scope, typeNode.typeName.name)?.defs ?? []).flatMap((definition) => {
        const node = definition.node;
        if (node.type === AST_NODE_TYPES.TSTypeAliasDeclaration) {
          return readCastTargetMembers(scope, node.typeAnnotation, visitedNames);
        }
        // An interface that extends something is checked where it is declared, against what it extends.
        return node.type === AST_NODE_TYPES.TSInterfaceDeclaration && node.extends.length === 0 ? node.body.body : [];
      });
    }
    default: {
      return [];
    }
  }
}

/**
 * Reads the import clause that binds a name, when the name is bound by an import from one of the given modules.
 *
 * @param scope - The scope the name is written in.
 * @param name - The local name.
 * @param moduleNames - The modules the import may come from.
 * @param shouldAllowTypeImport - Whether an `import type` declaration counts.
 * @returns The import clause, or `null` when the name is bound otherwise.
 */
function readImportSpecifier(scope: Scope, name: string, moduleNames: ReadonlySet<string>, shouldAllowTypeImport: boolean): null | TSESTree.ImportClause {
  const definition = findVariable(scope, name)?.defs[0];
  if (definition?.type !== TSESLint.Scope.DefinitionType.ImportBinding) {
    return null;
  }

  const declaration = definition.parent;
  const isMatchingImport = declaration.type === AST_NODE_TYPES.ImportDeclaration && (shouldAllowTypeImport || declaration.importKind !== 'type')
    && moduleNames.has(declaration.source.value);
  return isMatchingImport ? definition.node as TSESTree.ImportClause : null;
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
 * Reads the type of a node from the type checker.
 *
 * @param typeServices - The type information.
 * @param node - The node: a type, an `extends` clause or an expression.
 * @returns The type.
 */
function readNodeType(typeServices: TypeServices, node: TSESTree.Node): Type {
  return typeServices.checker.getTypeAtLocation(typeServices.services.esTreeNodeToTSNodeMap.get(node));
}

/**
 * Reads the Obsidian base a type name or an `extends` expression names, unless it is `Plugin`.
 *
 * With type information the base must be an Obsidian class, a type with a value declaration: an Obsidian data
 * interface (`CachedMetadata`, `FrontmatterLinkCache`, `RequestUrlParam`) is something a repository builds its own
 * types from, while a class (`Notice`, `View`, `Menu`) is a runtime object whose extra members are Obsidian's.
 *
 * @param scope - The scope the name is written in.
 * @param typeServices - The type information, or `null` when the file is linted without it.
 * @param name - The type name or the `extends` expression.
 * @param typeNode - The node whose type is the base.
 * @returns The base, or an empty list when the name is not an Obsidian class.
 */
function readObsidianBases(
  scope: Scope,
  typeServices: null | TypeServices,
  name: TSESTree.EntityName | TSESTree.Expression,
  typeNode: TSESTree.Node
): ObsidianBase[] {
  const baseName = readObsidianTypeName(scope, name);
  if (baseName === null || baseName === PLUGIN_TYPE_NAME) {
    return [];
  }

  if (!typeServices) {
    return [{ name: baseName, type: null }];
  }

  const type = readNodeType(typeServices, typeNode);
  return type.getSymbol()?.valueDeclaration ? [{ name: baseName, type }] : [];
}

/**
 * Checks whether a type is declared by `obsidian` or `obsidian-typings`, and names it.
 *
 * @param type - The type.
 * @returns The type's name, or `null` when another file declares it.
 */
function readObsidianDeclaredTypeName(type: Type): null | string {
  const typeSymbol = type.aliasSymbol ?? type.getSymbol();
  const declarations = typeSymbol?.getDeclarations() ?? [];
  const isDeclaredByObsidian = declarations.some((declaration) => OBSIDIAN_DECLARATION_FILE_REG_EXP.test(declaration.getSourceFile().fileName));
  return typeSymbol && isDeclaredByObsidian ? typeSymbol.getName() : null;
}

/**
 * Reads the name a type reference imports from `obsidian` or `obsidian-typings`: an identifier bound by a named import,
 * or a member of a namespace import, in either type or value position.
 *
 * @param scope - The scope the name is written in.
 * @param name - The type name or the `extends` expression.
 * @returns The name exported by the module, or `null` when the name is not such an import.
 */
function readObsidianTypeName(scope: Scope, name: TSESTree.EntityName | TSESTree.Expression): null | string {
  if (name.type === AST_NODE_TYPES.Identifier) {
    const specifier = readImportSpecifier(scope, name.name, OBSIDIAN_TYPE_MODULE_NAMES, true);
    if (specifier?.type !== AST_NODE_TYPES.ImportSpecifier) {
      return null;
    }
    return specifier.imported.type === AST_NODE_TYPES.Identifier ? specifier.imported.name : specifier.imported.value;
  }

  // The parser admits only an identifier, a qualified name or, in an `extends` clause, a dotted member expression.
  const [namespaceName, property] = name.type === AST_NODE_TYPES.TSQualifiedName
    ? [name.left, name.right]
    : [castTo<TSESTree.MemberExpression>(name).object, castTo<TSESTree.MemberExpression>(name).property];
  if (namespaceName.type !== AST_NODE_TYPES.Identifier || property.type !== AST_NODE_TYPES.Identifier) {
    return null;
  }

  const specifier = readImportSpecifier(scope, namespaceName.name, OBSIDIAN_TYPE_MODULE_NAMES, true);
  return specifier?.type === AST_NODE_TYPES.ImportNamespaceSpecifier ? property.name : null;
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
    const specifier = readImportSpecifier(scope, expression.name, new Set([OBSIDIAN_MODULE_NAME]), false);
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

  const specifier = readImportSpecifier(scope, expression.object.name, new Set([OBSIDIAN_MODULE_NAME]), false);
  return specifier?.type === AST_NODE_TYPES.ImportNamespaceSpecifier ? expression.property.name : null;
}

/**
 * Reads the type information of the linted file.
 *
 * @param context - The rule context.
 * @returns The type information, or `null` when the file is linted without it.
 */
function readTypeServices(context: Rule.RuleContext): null | TypeServices {
  const services = context.sourceCode.parserServices as ParserServices;
  const checker = services.program?.getTypeChecker();
  return checker ? { checker, services } : null;
}

/**
 * Reports each member a local shape writes beside its Obsidian bases. With type information, a member the public API
 * declares on a base is not reported, since writing it again narrows its type and claims nothing new; a
 * custom-event overload never is.
 *
 * @param context - The rule context.
 * @param isStringLiteralType - The check of whether a type is a string-literal type or a union of them.
 * @param bases - The Obsidian bases; nothing is reported when there is none.
 * @param members - The members the shape spells.
 */
function reportAddedMembers(
  context: Rule.RuleContext,
  isStringLiteralType: StringLiteralTypeCheck,
  bases: readonly ObsidianBase[],
  members: readonly TSESTree.TypeElement[]
): void {
  const base = bases[0];
  if (!base) {
    return;
  }

  for (const member of members) {
    if (isCustomEventOverload(member, isStringLiteralType)) {
      continue;
    }

    const memberName = 'key' in member && !member.computed ? readKeyName(member.key) : null;
    if (memberName !== null && bases.some((candidate) => candidate.type !== null && isPublicObsidianMember(candidate.type, memberName))) {
      continue;
    }

    context.report({
      data: { base: base.name, name: memberName ?? describeNode(member) },
      loc: member.loc,
      messageId: ADDED_MEMBER_MESSAGE_ID
    });
  }
}

/**
 * Reports each member a cast of an Obsidian value spells on the spot that the public API does not declare on the
 * value's type. An anonymous type, such as that of the `Platform` constant, is named by the cast expression.
 *
 * @param params - The cast and its context.
 */
function reportAddedMembersCast(params: ReportAddedMembersCastParams): void {
  const { context, expression, isStringLiteralType, node, typeNode, typeServices } = params;
  if (!typeServices) {
    return;
  }

  const scope = castTo<Scope>(context.sourceCode.getScope(node));
  const members = readCastTargetMembers(scope, typeNode, new Set());
  if (members.length === 0) {
    return;
  }

  const castExpression = unwrapLooseCasts(expression);
  const type = typeServices.checker.getNonNullableType(readNodeType(typeServices, castExpression));
  const typeName = readObsidianDeclaredTypeName(type);
  if (typeName === null || typeName === PLUGIN_TYPE_NAME) {
    return;
  }

  const baseName = typeName.startsWith(ANONYMOUS_SYMBOL_NAME_PREFIX) ? context.sourceCode.getText(castTo<Rule.Node>(castExpression)) : typeName;
  reportAddedMembers(context, isStringLiteralType, [{ name: baseName, type }], members);
}

/**
 * Reports a cast of a class imported from `obsidian` to a locally written constructor type.
 *
 * @param context - The rule context.
 * @param node - The cast node to report.
 * @param expression - The expression being cast.
 * @param typeNode - The type it is cast to.
 */
function reportConstructorCast(context: Rule.RuleContext, node: Rule.Node, expression: TSESTree.Expression, typeNode: TSESTree.TypeNode): void {
  const scope = castTo<Scope>(context.sourceCode.getScope(node));
  const name = readObsidianValueImportName(scope, unwrapLooseCasts(expression));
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
