import { toRuleTesterModule } from '@mnaoumov/typescript-dev-toolkit/linters/eslint-rules/rule-tester-helper';
import { RuleTester } from '@typescript-eslint/rule-tester';
import dedent from 'dedent';
import { join } from 'node:path';
import {
  afterAll,
  describe,
  it
} from 'vitest';

import {
  ADDED_MEMBER_MESSAGE_ID,
  CONSTRUCTOR_CAST_MESSAGE_ID,
  MESSAGE_ID,
  noLocalObsidianInternals
} from './no-local-obsidian-internals.ts';

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester();

const typedRuleTester = new RuleTester({
  languageOptions: {
    parserOptions: {
      // A one-file program of its own: rooted at the repository, every case paid for the whole repository's program.
      projectService: true,
      // eslint-disable-next-line unicorn/name-replacements -- `tsconfigRootDir` is a `typescript-eslint` parser option.
      tsconfigRootDir: join(import.meta.dirname, '../../../test-fixtures/typed-rule-tester')
    }
  }
});

typedRuleTester.run('no-local-obsidian-internals (type-aware)', toRuleTesterModule(noLocalObsidianInternals), {
  invalid: [
    {
      code: 'type MyEventName = string; declare module \'obsidian\' { interface Workspace { on(name: MyEventName, callback: () => void): void; } }',
      errors: [{ data: { name: 'on' }, messageId: MESSAGE_ID }],
      name: 'an event overload whose name is an alias of string'
    },
    {
      code: 'type MyEventName = \'a\' | 42; declare module \'obsidian\' { interface Workspace { on(name: MyEventName, callback: () => void): void; } }',
      errors: [{ data: { name: 'on' }, messageId: MESSAGE_ID }],
      name: 'an event overload whose name is an alias of a union with a non-string member'
    }
  ],
  valid: [
    {
      code: 'type MyEventName = \'a\' | \'b\'; declare module \'obsidian\' { interface Workspace { on(name: MyEventName, callback: () => void): void; } }',
      name: 'an event overload whose name is an alias of a string-literal union'
    },
    {
      code: 'const MY_EVENT = \'a\'; declare module \'obsidian\' { interface Workspace { trigger(name: typeof MY_EVENT): void; } }',
      name: 'an event overload whose name is the type of a string constant'
    }
  ]
});

interface ExpectedAddedMemberError {
  readonly data: Record<string, string>;
  readonly messageId: string;
}

/**
 * Builds the expected report of a member added to an Obsidian type.
 *
 * @param name - The member name.
 * @param base - The Obsidian type.
 * @returns The expected error.
 */
function added(name: string, base: string): ExpectedAddedMemberError {
  return { data: { base, name }, messageId: ADDED_MEMBER_MESSAGE_ID };
}

typedRuleTester.run('no-local-obsidian-internals (type-aware added members)', toRuleTesterModule(noLocalObsidianInternals), {
  invalid: [
    {
      code: 'import type { Notice } from \'obsidian\'; interface NoticePrototype extends Notice { setAutoHide(value: boolean): void; hide(): void; }',
      errors: [added('setAutoHide', 'Notice')],
      name: 'a local interface extending an Obsidian class, leaving a public member alone'
    },
    {
      code: 'import type { App } from \'obsidian\'; type AppWithPlugins = App & { plugins: unknown; vault: unknown };',
      errors: [added('plugins', 'App')],
      name: 'an intersection, leaving a public member alone'
    },
    {
      code: 'import type { Notice } from \'obsidian\'; declare module \'obsidian\' { interface Notice { setAutoHide(): void; } } interface NoticePrototype extends Notice { setAutoHide(): void; }',
      errors: [{ data: { name: 'setAutoHide' }, messageId: MESSAGE_ID }, added('setAutoHide', 'Notice')],
      name: 'a member declared outside the public obsidian.d.ts, as obsidian-typings does, is still internal'
    },
    {
      code: 'import { Platform } from \'obsidian\'; Platform as unknown as { build: unknown };',
      errors: [added('build', 'Platform')],
      name: 'a cast of a value whose Obsidian type is anonymous, named by the expression'
    },
    {
      code: 'import type { Notice } from \'obsidian\'; declare const notice: Notice; (notice as unknown as { setAutoHide(value: boolean): void; hide(): void }).setAutoHide(true);',
      errors: [added('setAutoHide', 'Notice')],
      name: 'a double cast of an Obsidian value to a type literal'
    },
    {
      code: 'import type { App } from \'obsidian\'; declare function castTo<T>(value: unknown): T; declare const app: App; castTo<{ plugins: unknown }>(app);',
      errors: [added('plugins', 'App')],
      name: 'castTo of an Obsidian value with a type literal'
    },
    {
      code: 'import type { App } from \'obsidian\'; interface AppInternals { plugins: unknown; } type Alias = AppInternals; declare const app: App; app as unknown as Alias;',
      errors: [added('plugins', 'App')],
      name: 'a cast to a local alias of a local interface'
    },
    {
      code: 'import type { WorkspaceLeaf } from \'obsidian\'; declare const leaf: null | WorkspaceLeaf; leaf as unknown as { internal: unknown } & { other: unknown };',
      errors: [added('internal', 'WorkspaceLeaf'), added('other', 'WorkspaceLeaf')],
      name: 'a cast of a nullable Obsidian value to an intersection of type literals'
    },
    {
      code: 'import type { App } from \'obsidian\'; declare const app: App; app as unknown as App & { plugins: unknown };',
      errors: [added('plugins', 'App')],
      name: 'a cast to an intersection with the Obsidian type, reported once'
    },
    {
      code: 'import type { Workspace } from \'obsidian\'; type MyEventName = \'a\'; interface W extends Workspace { on(name: MyEventName, callback: () => void): void; internal: unknown; }',
      errors: [added('internal', 'Workspace')],
      name: 'an internal member beside a custom-event overload named through an alias'
    },
    {
      code: 'import type { App, Notice } from \'obsidian\'; interface Own extends Notice { setAutoHide(): void; } declare const app: App; app as unknown as Own;',
      errors: [added('setAutoHide', 'Notice')],
      name: 'a cast to a local interface that extends a type, reported once where the interface is declared'
    }
  ],
  valid: [
    {
      code: 'import type { Notice } from \'obsidian\'; declare const notice: Notice; notice as unknown as { hide(): void };',
      name: 'a cast to members the Obsidian type already has'
    },
    {
      code: 'declare const value: { a: 1 }; value as unknown as { b: 1 };',
      name: 'a cast of a value whose type Obsidian does not declare'
    },
    {
      code: 'import type { Plugin } from \'obsidian\'; declare const plugin: Plugin; plugin as unknown as { api: unknown };',
      name: 'a cast of a Plugin, which is how a third-party plugin is typed'
    },
    {
      code: 'import type { CachedMetadata, FrontmatterLinkCache } from \'obsidian\'; interface CachedMetadataEx extends CachedMetadata { features: string[]; } type WithOffsets = FrontmatterLinkCache & { startOffset: number };',
      name: 'an own type built from an Obsidian data interface'
    },
    {
      code: 'import type { View, WorkspaceLeaf } from \'obsidian\'; interface LoadedWorkspaceLeaf<TView extends View> extends WorkspaceLeaf { readonly view: TView; }',
      name: 'a public member restated to narrow its type'
    },
    {
      code: 'declare const text: string; text as unknown as { internal: unknown };',
      name: 'a cast of a primitive value, whose type has no symbol'
    },
    {
      code: 'import type { App } from \'obsidian\'; declare const app: App; app as unknown as Undeclared;',
      name: 'a cast to an undeclared type name'
    },
    {
      code: 'import type { App } from \'obsidian\'; declare const app: App; app as unknown as Set<string>;',
      name: 'a cast to a type with type arguments'
    },
    {
      code: 'import type { App } from \'obsidian\'; declare const app: App; app as unknown as string;',
      name: 'a cast to a type that is not an object type'
    }
  ]
});

const CAST_ERROR = { data: { name: 'LinkValue' }, messageId: CONSTRUCTOR_CAST_MESSAGE_ID };

ruleTester.run('no-local-obsidian-internals (constructor casts)', toRuleTesterModule(noLocalObsidianInternals), {
  invalid: [
    {
      code: 'import { LinkValue } from \'obsidian\'; castTo<new (app: App, value: string) => LinkValue>(LinkValue);',
      errors: [CAST_ERROR],
      name: 'castTo with an inline constructor type'
    },
    {
      code: 'import { LinkValue as Value } from \'obsidian\'; castTo<new () => Value>(Value);',
      errors: [CAST_ERROR],
      name: 'an aliased import, named by its exported name'
    },
    {
      code: 'import { \'LinkValue\' as Value } from \'obsidian\'; castTo<new () => Value>(Value);',
      errors: [CAST_ERROR],
      name: 'an import whose exported name is a string literal'
    },
    {
      code: 'import { LinkValue } from \'obsidian\'; helpers.castTo<{ new (): LinkValue }>(LinkValue);',
      errors: [CAST_ERROR],
      name: 'castTo called as a member, with a construct signature in a type literal'
    },
    {
      code: 'import { LinkValue } from \'obsidian\'; type Ctor = new () => LinkValue; type Alias = Ctor; castTo<Alias>(LinkValue);',
      errors: [CAST_ERROR],
      name: 'a local alias of a local alias of a constructor type'
    },
    {
      code: 'import { LinkValue } from \'obsidian\'; interface Ctor { new (): LinkValue; } LinkValue as unknown as Ctor;',
      errors: [CAST_ERROR],
      name: 'a double cast to a local interface with a construct signature'
    },
    {
      code: 'import { LinkValue } from \'obsidian\'; LinkValue as any as (new () => LinkValue) & { extra: 1 };',
      errors: [CAST_ERROR],
      name: 'a double cast through any to an intersection holding a constructor type'
    },
    {
      code: 'import { LinkValue } from \'obsidian\'; LinkValue as new () => LinkValue;',
      errors: [CAST_ERROR],
      name: 'a single cast'
    },
    {
      code: 'import { LinkValue } from \'obsidian\'; <new () => LinkValue><unknown>LinkValue;',
      errors: [CAST_ERROR],
      name: 'an angle-bracket double cast'
    },
    {
      code: 'import * as obsidian from \'obsidian\'; castTo<new () => obsidian.LinkValue>(obsidian.LinkValue);',
      errors: [CAST_ERROR],
      name: 'a member of a namespace import'
    },
    {
      code: 'import { LinkValue } from \'obsidian\'; castTo<new () => LinkValue>(LinkValue as unknown);',
      errors: [CAST_ERROR],
      name: 'castTo of an argument already cast to unknown'
    }
  ],
  valid: [
    {
      code: 'import { LinkValue } from \'obsidian\'; castTo<LinkValueConstructor>(LinkValue);',
      name: 'a constructor type that is not declared in the file'
    },
    {
      code: 'import type { LinkValueConstructor } from \'obsidian-typings\'; import { LinkValue } from \'obsidian\'; castTo<LinkValueConstructor>(LinkValue);',
      name: 'a constructor type imported from obsidian-typings'
    },
    {
      code: 'import { LinkValue } from \'some-library\'; castTo<new () => LinkValue>(LinkValue);',
      name: 'a class imported from another module'
    },
    {
      code: 'import type { LinkValue } from \'obsidian\'; castTo<new () => LinkValue>(LinkValue);',
      name: 'a type-only import declaration'
    },
    {
      code: 'import { type LinkValue } from \'obsidian\'; castTo<new () => LinkValue>(LinkValue);',
      name: 'a type-only import specifier'
    },
    {
      code: 'import LinkValue from \'obsidian\'; castTo<new () => LinkValue>(LinkValue);',
      name: 'a default import'
    },
    {
      code: 'class LinkValue {} castTo<new () => LinkValue>(LinkValue);',
      name: 'a local class'
    },
    {
      code: 'castTo<new () => LinkValue>(LinkValue);',
      name: 'an undeclared name'
    },
    {
      code: 'import { LinkValue } from \'obsidian\'; castTo<{ value: string }>(LinkValue);',
      name: 'a type literal with no construct signature'
    },
    {
      code: 'import { LinkValue } from \'obsidian\'; interface Shape { value: string; } castTo<Shape>(LinkValue);',
      name: 'a local interface with no construct signature'
    },
    {
      code: 'import { LinkValue } from \'obsidian\'; type Loop = Loop; castTo<Loop>(LinkValue);',
      name: 'a recursive alias'
    },
    {
      code: 'import { LinkValue } from \'obsidian\'; castTo<Namespace.Ctor>(LinkValue);',
      name: 'a qualified type name'
    },
    {
      code: 'import { LinkValue } from \'obsidian\'; const link = castTo<LinkValue>(value);',
      name: 'a cast of another value'
    },
    {
      code: 'import { LinkValue } from \'obsidian\'; castTo(LinkValue);',
      name: 'castTo with no type argument'
    },
    {
      code: 'import { LinkValue } from \'obsidian\'; castTo<new () => LinkValue>();',
      name: 'castTo with no argument'
    },
    {
      code: 'import { LinkValue } from \'obsidian\'; castTo<new () => LinkValue>(...values);',
      name: 'castTo of a spread argument'
    },
    {
      code: 'import { LinkValue } from \'obsidian\'; convert<new () => LinkValue>(LinkValue);',
      name: 'another generic function'
    },
    {
      code: 'import { LinkValue } from \'obsidian\'; helpers[\'castTo\']<new () => LinkValue>(LinkValue);',
      name: 'castTo read by a computed key'
    },
    {
      code: 'import * as obsidian from \'obsidian\'; castTo<new () => unknown>(obsidian[\'LinkValue\']);',
      name: 'a namespace member read by a computed key'
    },
    {
      code: 'import { LinkValue } from \'obsidian\'; castTo<new () => unknown>(LinkValue.prototype);',
      name: 'a member of a named import'
    },
    {
      code: 'import { LinkValue } from \'obsidian\'; LinkValue as unknown;',
      name: 'a cast to unknown alone'
    }
  ]
});

ruleTester.run('no-local-obsidian-internals', toRuleTesterModule(noLocalObsidianInternals), {
  invalid: [
    {
      code: 'declare module \'obsidian\' { interface MetadataCache { updateRelatedLinks(names: string[]): void; } }',
      errors: [{ data: { name: 'updateRelatedLinks' }, messageId: MESSAGE_ID }],
      name: 'an internal method added to an Obsidian class'
    },
    {
      code: 'declare module \'obsidian\' { interface View { backlink?: unknown; outgoingLink?: unknown; } }',
      errors: [{ data: { name: 'backlink' }, messageId: MESSAGE_ID }, { data: { name: 'outgoingLink' }, messageId: MESSAGE_ID }],
      name: 'each internal property reported on its own'
    },
    {
      code: 'declare module \'obsidian\' { export interface App { \'plugins\': unknown; } }',
      errors: [{ data: { name: 'plugins' }, messageId: MESSAGE_ID }],
      name: 'an exported interface, with a string-literal key'
    },
    {
      code: 'declare module \'obsidian\' { interface App extends Internals {} }',
      errors: [{ data: { name: 'extends Internals' }, messageId: MESSAGE_ID }],
      name: 'an extends clause, which bolts members on'
    },
    {
      code: 'declare module \'obsidian\' { interface App extends internals.App {} }',
      errors: [{ data: { name: 'extends' }, messageId: MESSAGE_ID }],
      name: 'an extends clause naming a qualified type'
    },
    {
      code: 'declare module \'obsidian\' { interface App { [key: string]: unknown; } }',
      errors: [{ data: { name: 'TSIndexSignature' }, messageId: MESSAGE_ID }],
      name: 'an index signature'
    },
    {
      code: 'declare module \'obsidian\' { interface App { [Symbol.iterator](): void; } }',
      errors: [{ data: { name: 'TSMethodSignature' }, messageId: MESSAGE_ID }],
      name: 'a computed method key'
    },
    {
      code: 'declare module \'obsidian\' { class InternalView {} function internalHelper(): void; type InternalShape = string; enum InternalKind { A } namespace Inner {} }',
      errors: [
        { data: { name: 'InternalView' }, messageId: MESSAGE_ID },
        { data: { name: 'internalHelper' }, messageId: MESSAGE_ID },
        { data: { name: 'InternalShape' }, messageId: MESSAGE_ID },
        { data: { name: 'InternalKind' }, messageId: MESSAGE_ID },
        { data: { name: 'Inner' }, messageId: MESSAGE_ID }
      ],
      name: 'a declaration that is not an interface, reported whole'
    },
    {
      code: 'declare module \'obsidian\' { namespace Outer.Inner {} }',
      errors: [{ data: { name: 'TSModuleDeclaration' }, messageId: MESSAGE_ID }],
      name: 'a namespace with a dotted name'
    },
    {
      code: 'declare module \'obsidian\' { const internalValue: string; }',
      errors: [{ data: { name: 'VariableDeclaration' }, messageId: MESSAGE_ID }],
      name: 'a variable declaration'
    },
    {
      code: 'declare module \'obsidian\' { interface Workspace { on(name: string, callback: () => void): EventRef; } }',
      errors: [{ data: { name: 'on' }, messageId: MESSAGE_ID }],
      name: 'an event overload whose name is a plain string, which is not a custom event'
    },
    {
      code: 'declare module \'obsidian\' { interface Workspace { on(name: \'a\' | string, callback: () => void): EventRef; } }',
      errors: [{ data: { name: 'on' }, messageId: MESSAGE_ID }],
      name: 'an event overload whose union admits any string'
    },
    {
      code: 'declare module \'obsidian\' { interface Workspace { on(name: MyEventName, callback: () => void): EventRef; } }',
      errors: [{ data: { name: 'on' }, messageId: MESSAGE_ID }],
      name: 'an event overload whose name is an alias, linted without type information'
    },
    {
      code: 'declare module \'obsidian\' { interface Workspace { on(name: 42, callback: () => void): EventRef; } }',
      errors: [{ data: { name: 'on' }, messageId: MESSAGE_ID }],
      name: 'an event overload whose name is a number literal'
    },
    {
      code: 'declare module \'obsidian\' { interface Workspace { on(...args: [\'a\']): EventRef; } }',
      errors: [{ data: { name: 'on' }, messageId: MESSAGE_ID }],
      name: 'an event overload whose first parameter is a rest parameter'
    },
    {
      code: 'declare module \'obsidian\' { interface Workspace { on(name): EventRef; } }',
      errors: [{ data: { name: 'on' }, messageId: MESSAGE_ID }],
      name: 'an event overload whose first parameter is untyped'
    },
    {
      code: 'declare module \'obsidian\' { interface Workspace { on(): EventRef; } }',
      errors: [{ data: { name: 'on' }, messageId: MESSAGE_ID }],
      name: 'an event overload with no parameter'
    },
    {
      code: 'declare module \'obsidian\' { interface Workspace { on: (name: \'a\') => EventRef; } }',
      errors: [{ data: { name: 'on' }, messageId: MESSAGE_ID }],
      name: 'an event property rather than a method overload'
    },
    {
      code: 'declare module \'obsidian\' { interface Workspace { on(name: \'my-event\', callback: () => void): EventRef; getInternal(): void; } }',
      errors: [{ data: { name: 'getInternal' }, messageId: MESSAGE_ID }],
      name: 'an internal member beside an exempt custom-event overload'
    }
  ],
  valid: [
    {
      code: 'declare module \'obsidian\' { interface Workspace { on(name: \'my-event\', callback: () => void): EventRef; } }',
      name: 'a custom-event `on` overload'
    },
    {
      code: dedent`
        declare module 'obsidian' {
          interface Workspace {
            off(name: 'a' | 'b', callback: () => void): void;
            trigger(name: 'a'): void;
            tryTrigger(name: 'a', args: unknown[]): void;
            'on'(name: 'a'): EventRef;
          }
        }
      `,
      name: 'every custom-event method, with a union of string literals'
    },
    {
      code: 'declare module \'obsidian\' { interface Workspace {} }',
      name: 'an empty augmentation, which adds nothing'
    },
    {
      code: 'declare module \'obsidian-typings\' { interface PluginsPluginsRecord { templater: unknown; } }',
      name: 'the obsidian-typings extension point for third-party plugin types'
    },
    {
      code: 'declare module \'@obsidian-typings/implementations\' { interface App { internal: unknown; } }',
      name: 'any other module'
    },
    {
      code: 'declare module \'obsidian\';',
      name: 'a shorthand ambient module, which has no body'
    },
    {
      code: 'declare namespace obsidian { const internalValue: string; }',
      name: 'a namespace whose name is an identifier rather than a module string'
    },
    {
      code: 'interface MetadataCache { updateRelatedLinks(names: string[]): void; }',
      name: 'a local interface outside any augmentation'
    }
  ]
});

ruleTester.run('no-local-obsidian-internals (added members, without type information)', toRuleTesterModule(noLocalObsidianInternals), {
  invalid: [
    {
      code: 'import type { Notice } from \'obsidian\'; interface NoticePrototype extends Notice { setAutoHide(value: boolean): void; hide(): void; }',
      errors: [added('setAutoHide', 'Notice'), added('hide', 'Notice')],
      name: 'a local interface extending an Obsidian class, every member reported'
    },
    {
      code: 'import { Notice as ObsidianNotice } from \'obsidian\'; interface Local extends ObsidianNotice { internal: unknown; }',
      errors: [added('internal', 'Notice')],
      name: 'an aliased import, named by its exported name'
    },
    {
      code: 'import { \'Notice\' as ObsidianNotice } from \'obsidian\'; interface Local extends ObsidianNotice { internal: unknown; }',
      errors: [added('internal', 'Notice')],
      name: 'an import whose exported name is a string literal'
    },
    {
      code: 'import * as obsidian from \'obsidian\'; interface Local extends obsidian.Workspace { internal: unknown; }',
      errors: [added('internal', 'Workspace')],
      name: 'an interface extending a member of a namespace import'
    },
    {
      code: 'import type { App } from \'obsidian\'; type AppWithPlugins = App & { plugins: unknown };',
      errors: [added('plugins', 'App')],
      name: 'an intersection in a type alias'
    },
    {
      code: 'import type * as obsidian from \'obsidian\'; declare function read(app: obsidian.App & { \'plugins\': unknown }): void;',
      errors: [added('plugins', 'App')],
      name: 'an intersection with a qualified name in an annotation, with a string-literal key'
    },
    {
      code: 'import type { App } from \'obsidian-typings\'; declare const app: App & { [key: string]: unknown; [Symbol.iterator](): void };',
      errors: [added('TSIndexSignature', 'App'), added('TSMethodSignature', 'App')],
      name: 'an obsidian-typings type, with an index signature and a computed key'
    },
    {
      code: 'import type { App } from \'obsidian\'; declare const value: unknown; value as App & { plugins: unknown };',
      errors: [added('plugins', 'App')],
      name: 'an intersection in a cast'
    },
    {
      code: 'import type { Workspace } from \'obsidian\'; interface W extends Workspace { on(name: \'my-event\', callback: () => void): void; internal: unknown; }',
      errors: [added('internal', 'Workspace')],
      name: 'an internal member beside a custom-event overload'
    },
    {
      code: 'import type { App } from \'obsidian\'; declare module \'obsidian\' { type Shape = App & { internal: unknown }; }',
      errors: [{ data: { name: 'Shape' }, messageId: MESSAGE_ID }],
      name: 'an intersection inside an augmentation, reported once as the augmentation'
    }
  ],
  valid: [
    {
      code: 'import type { Plugin } from \'obsidian\'; type DataviewPlugin = Plugin & { api: unknown }; interface Templater extends Plugin { templater: unknown; }',
      name: 'a third-party plugin typed against Plugin'
    },
    {
      code: 'import type { Notice } from \'obsidian\'; interface Local extends Notice {}',
      name: 'an interface that adds nothing'
    },
    {
      code: 'import type { Workspace } from \'obsidian\'; interface W extends Workspace { on(name: \'my-event\', callback: () => void): void; }',
      name: 'an interface adding only a custom-event overload'
    },
    {
      code: 'import type { Shape } from \'./shape.ts\'; interface Local extends Shape { a: 1; } type Other = Shape & { b: 1 };',
      name: 'a base imported from another module'
    },
    {
      code: 'interface Base { a: 1; } interface Local extends Base { b: 1; } type Other = Base & { c: 1 };',
      name: 'a local base'
    },
    {
      code: 'import Default from \'obsidian\'; import * as obsidian from \'obsidian\'; interface A extends Default { a: 1; } type B = obsidian[\'App\'] & { b: 1 }; type C = obsidian.App.Inner & { c: 1 }; interface E extends obsidian.App.Inner { e: 1; } interface D extends Partial<obsidian.App> { d: 1; }',
      name: 'a default import, a computed member, a nested qualified name and a generic wrapper'
    },
    {
      code: 'import { Holder } from \'obsidian\'; interface Local extends Holder.Inner { a: 1; }',
      name: 'a member of a named import rather than a namespace'
    },
    {
      code: 'import type { App } from \'obsidian\'; type Pair = App & Map<string, string>;',
      name: 'an intersection with no type literal'
    },
    {
      code: 'import type { Notice } from \'obsidian\'; declare const notice: Notice; notice as unknown as { setAutoHide(): void };',
      name: 'a cast to a type literal, which needs type information'
    }
  ]
});
