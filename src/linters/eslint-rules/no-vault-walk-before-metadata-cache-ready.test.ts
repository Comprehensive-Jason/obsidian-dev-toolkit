import type { TestCaseError } from '@typescript-eslint/rule-tester';

import { toRuleTesterModule } from '@mnaoumov/typescript-dev-toolkit/linters/eslint-rules/rule-tester-helper';
import { RuleTester } from '@typescript-eslint/rule-tester';
import { Linter } from 'eslint';
import {
  afterAll,
  describe,
  expect,
  it
} from 'vitest';

import {
  MESSAGE_ID,
  noVaultWalkBeforeMetadataCacheReady
} from './no-vault-walk-before-metadata-cache-ready.ts';

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester();

/**
 * Builds the expected error for a walk reached from an entry point.
 *
 * @param method - The walk method.
 * @param entry - The entry point.
 * @returns The expected error.
 */
function walkError(method: string, entry: string): TestCaseError<typeof MESSAGE_ID> {
  return { data: { entry, method }, messageId: MESSAGE_ID };
}

ruleTester.run('no-vault-walk-before-metadata-cache-ready', toRuleTesterModule(noVaultWalkBeforeMetadataCacheReady), {
  invalid: [
    {
      code: 'class P extends Plugin { onload(): void { for (const file of this.app.vault.getMarkdownFiles()) { use(file); } } }',
      errors: [walkError('getMarkdownFiles', 'onload')],
      name: 'getMarkdownFiles in onload'
    },
    {
      code: 'class P extends PluginBase { async onloadAsync(): Promise<void> { const files = this.app.vault.getFiles(); use(files); } }',
      errors: [walkError('getFiles', 'onloadAsync')],
      name: 'getFiles in onloadAsync'
    },
    {
      code: 'class C extends LayoutReadyComponent { onLayoutReady(): void { this.app.vault.getAllLoadedFiles().forEach(use); } }',
      errors: [walkError('getAllLoadedFiles', 'onLayoutReady')],
      name: 'getAllLoadedFiles in an onLayoutReady override'
    },
    {
      code: 'class P extends Plugin { onload(): void { this.app.workspace.onLayoutReady(() => { const files = this.app.vault.getMarkdownFiles(); use(files); }); } }',
      errors: [walkError('getMarkdownFiles', 'onLayoutReady')],
      name: 'a walk in a workspace.onLayoutReady callback'
    },
    {
      code: 'onLayoutReadyEx(app.workspace, () => { app.vault.getMarkdownFiles().map((file) => app.metadataCache.getFileCache(file)); });',
      errors: [walkError('getMarkdownFiles', 'onLayoutReadyEx')],
      name: 'getFileCache over every file in an onLayoutReadyEx callback'
    },
    {
      code: 'class P extends PluginBase { onloadAsync(): void { this.addChild(new CallbackLayoutReadyComponent(this.app, () => { index(this.app.vault.getMarkdownFiles()); })); } }',
      errors: [walkError('getMarkdownFiles', 'CallbackLayoutReadyComponent')],
      name: 'a walk in a CallbackLayoutReadyComponent callback'
    },
    {
      code: 'class P extends Plugin { onload(): void { this.buildIndex(); } private buildIndex(): void { const files = this.app.vault.getMarkdownFiles(); use(files); } }',
      errors: [walkError('getMarkdownFiles', 'onload')],
      name: 'a walk in a helper method onload calls'
    },
    {
      code: 'class P extends Plugin { onload(): void { this.a(); } private a(): void { this.b(); } private b(): void { this.app.vault.getFiles(); } }',
      errors: [walkError('getFiles', 'onload')],
      name: 'a walk two helper methods deep'
    },
    {
      code: 'class P extends Plugin { onload(): void { this.a(); } private a(): void { this.a(); this.app.vault.getFiles(); } }',
      errors: [walkError('getFiles', 'onload')],
      name: 'a walk in a recursive helper'
    },
    {
      code: 'class P extends Plugin { onload(): void { this.index(); } private readonly index = (): void => { this.app.vault.getFiles(); }; }',
      errors: [walkError('getFiles', 'onload')],
      name: 'a walk in an arrow class field onload calls'
    },
    {
      code: 'class P extends Plugin { onload(): void { invokeAsyncSafely(async () => { await sleep(1); this.app.vault.getMarkdownFiles(); }); } }',
      errors: [walkError('getMarkdownFiles', 'onload')],
      name: 'a walk in an invokeAsyncSafely callback'
    },
    {
      code: 'class P extends Plugin { onload(): void { void (async () => { vault.getMarkdownFiles(); })(); } }',
      errors: [walkError('getMarkdownFiles', 'onload')],
      name: 'a walk in an immediately invoked function, on a bare vault'
    },
    {
      code: 'class P extends Plugin { async onload(): Promise<void> { this.app.vault.getFiles(); await ensureMetadataCacheReady(this.app); } }',
      errors: [walkError('getFiles', 'onload')],
      name: 'a walk before the ensureMetadataCacheReady await'
    },
    {
      code: 'class P extends Plugin { onload(): void { void ensureMetadataCacheReady(this.app); this.app.vault.getFiles(); } }',
      errors: [walkError('getFiles', 'onload')],
      name: 'an ensureMetadataCacheReady call that is not awaited'
    },
    {
      code: 'class P extends Plugin { async onload(): Promise<void> { const run = async (): Promise<void> => { await ensureMetadataCacheReady(this.app); }; await run(); this.app.vault?.getFiles(); } }',
      errors: [walkError('getFiles', 'onload')],
      name: 'an ensureMetadataCacheReady await inside another function does not guard'
    }
  ],
  valid: [
    {
      code: 'class P extends Plugin { async onload(): Promise<void> { await ensureMetadataCacheReady(this.app); this.app.vault.getMarkdownFiles(); } }',
      name: 'a walk after an awaited ensureMetadataCacheReady'
    },
    {
      code: 'class P extends Plugin { async onload(): Promise<void> { await lib.ensureMetadataCacheReady(this.app); this.buildIndex(); } private buildIndex(): void { this.app.vault.getFiles(); } }',
      name: 'a helper called after an awaited ensureMetadataCacheReady'
    },
    {
      code: 'class C extends MetadataCacheReadyComponent { onMetadataCacheReady(): void { this.app.vault.getMarkdownFiles(); } }',
      name: 'a walk in onMetadataCacheReady'
    },
    {
      code: 'class P extends PluginBase { onloadAsync(): void { this.addChild(new CallbackMetadataCacheReadyComponent(this.app, () => { this.app.vault.getMarkdownFiles(); })); } }',
      name: 'a walk in a CallbackMetadataCacheReadyComponent callback'
    },
    {
      code: 'class P extends Plugin { onload(): void { this.addCommand({ callback: () => { this.app.vault.getMarkdownFiles(); }, id: \'x\', name: \'X\' }); } }',
      name: 'a walk in a command callback, which the user starts'
    },
    {
      code: 'class P extends Plugin { onload(): void { this.registerEvent(this.app.vault.on(\'create\', () => { this.app.vault.getFiles(); })); } }',
      name: 'a walk in an event handler'
    },
    {
      code: 'class P extends Plugin { onload(): void { this.addCommand({ callback: () => { this.reindex(); }, id: \'x\', name: \'X\' }); } private reindex(): void { this.app.vault.getFiles(); } }',
      name: 'a helper method called only from a command'
    },
    {
      code: 'class P extends Plugin { private reindex(): void { this.app.vault.getFiles(); } }',
      name: 'a helper method nobody calls'
    },
    {
      code: 'class P extends Plugin { onload(): void { other.reindex(); } private reindex(): void { this.app.vault.getFiles(); } }',
      name: 'a same-named method called on another object'
    },
    {
      code: 'class A { onload(): void { this.reindex(); } } class B { reindex(): void { this.app.vault.getFiles(); } }',
      name: 'a same-named method of another class'
    },
    {
      code: 'class P extends Plugin { onload(): void { return; } index(): void { this.app.vault.getFiles(); } } function load(this: P): void { this.index(); }',
      name: 'a this.<name>() call outside any class'
    },
    {
      code: 'class P extends Plugin { static onload(): void { this.app.vault.getFiles(); } }',
      name: 'a static method named onload'
    },
    {
      code: 'class P extends Plugin { onload(): void { this.app.vault.getFileByPath(\'a.md\'); this.app.vault.getAbstractFileByPath(\'b\'); } }',
      name: 'a single-file lookup'
    },
    {
      code: 'class P extends Plugin { onload(): void { this.app.getFiles(); files.getMarkdownFiles(); getFiles(); getVault().getFiles(); } }',
      name: 'a walk method not called on a vault'
    },
    {
      code: 'this.app.vault.getMarkdownFiles(); function f(): void { app.vault.getFiles(); }',
      name: 'a walk outside any entry point'
    },
    {
      code: 'class P extends Plugin { onload(): void { setTimeout(() => { this.app.vault.getFiles(); }, 1); } }',
      name: 'a walk in a timer callback'
    }
  ]
});

describe('no-vault-walk-before-metadata-cache-ready under the default parser', () => {
  /**
   * Lints JavaScript with ESLint's own parser.
   *
   * @param code - The code.
   * @returns The rule's message IDs.
   */
  function lintWithEspree(code: string): string[] {
    const linter = new Linter();
    return linter.verify(code, {
      plugins: { test: { rules: { 'no-vault-walk-before-metadata-cache-ready': noVaultWalkBeforeMetadataCacheReady } } },
      rules: { 'test/no-vault-walk-before-metadata-cache-ready': 'error' }
    }).map((message) => message.messageId ?? message.message);
  }

  it('should report a walk in onload', () => {
    expect(lintWithEspree('class P { onload() { this.app.vault.getFiles(); } }')).toEqual([MESSAGE_ID]);
  });

  it('should read a string-literal method key and ignore a dynamic one', () => {
    expect(lintWithEspree('class P { [\'onload\']() { this.app.vault.getFiles(); } [name]() { this.app.vault.getFiles(); } }')).toEqual([MESSAGE_ID]);
  });

  it('should read a computed string-literal member call', () => {
    expect(lintWithEspree('class P { onload() { this.app[\'vault\'][\'getFiles\'](); this[\'index\'](); this[key](); } index() { vault.getMarkdownFiles(); } }')).toEqual([
      MESSAGE_ID,
      MESSAGE_ID
    ]);
  });

  it('should follow a private method', () => {
    expect(lintWithEspree('class P { onload() { this.#index(); } #index() { this.app.vault.getFiles(); } }')).toEqual([MESSAGE_ID]);
  });

  it('should ignore an onLayoutReady argument that is not a function and a call on a computed callee', () => {
    expect(lintWithEspree('workspace.onLayoutReady(handler); (fns[0])(() => vault.getFiles()); new Other(() => vault.getFiles());')).toEqual([]);
  });
});
