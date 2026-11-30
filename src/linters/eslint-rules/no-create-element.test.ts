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
  noCreateElement
} from './no-create-element.ts';

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester();

ruleTester.run('no-create-element', toRuleTesterModule(noCreateElement), {
  invalid: [
    {
      code: 'const span = view.dom.ownerDocument.createElement(\'span\');',
      errors: [{ messageId: MESSAGE_ID }],
      name: 'a CodeMirror widget building on its owner document'
    },
    {
      code: 'const div = activeDocument.createElement(\'div\');',
      errors: [{ messageId: MESSAGE_ID }],
      name: 'activeDocument'
    },
    {
      code: 'const el = doc?.createElement(tag);',
      errors: [{ messageId: MESSAGE_ID }],
      name: 'an optional call on a document that may be missing'
    },
    {
      code: 'const el = document.createElement(\'custom-el\', { is: \'x-el\' });',
      errors: [{ messageId: MESSAGE_ID }],
      name: 'the global document with options, which prefer-create-el skips'
    },
    {
      code: 'const el = document.createElement();',
      errors: [{ messageId: MESSAGE_ID }],
      name: 'the global document with no argument'
    },
    {
      code: 'function build(document: Document): HTMLElement { return document.createElement(\'div\'); }',
      errors: [{ messageId: MESSAGE_ID }],
      name: 'a parameter named document is not the global'
    },
    {
      code: 'import { document } from \'./fake-document.ts\'; document.createElement(\'div\');',
      errors: [{ messageId: MESSAGE_ID }],
      name: 'an import named document is not the global'
    }
  ],
  valid: [
    {
      code: 'const div = document.createElement(\'div\');',
      name: 'the global document with one argument, left to obsidianmd/prefer-create-el'
    },
    {
      code: 'interface Document { custom: string } document.createElement(\'div\');',
      name: 'a type-only Document declaration does not shadow the global'
    },
    {
      code: 'const svg = doc.createElementNS(\'http://www.w3.org/2000/svg\', \'svg\');',
      name: 'createElementNS'
    },
    {
      code: 'const el = createElement(\'div\'); const other = factory[\'createElement\'](\'div\');',
      name: 'a bare call and a computed key'
    },
    {
      code: 'function createElement(tag: string): void {} const value = doc.createElement;',
      name: 'a declaration and a reference that is not called'
    },
    {
      code: 'parentEl.createEl(\'span\'); parentEl.createDiv();',
      name: 'Obsidian\'s helpers'
    }
  ]
});

describe('no-create-element under the default parser', () => {
  /**
   * Lints JavaScript with ESLint's own parser and scope manager, which knows no type bindings.
   *
   * @param code - The code.
   * @returns The rule's message IDs.
   */
  function lintWithEspree(code: string): string[] {
    const linter = new Linter();
    return linter.verify(code, {
      plugins: { test: { rules: { 'no-create-element': noCreateElement } } },
      rules: { 'test/no-create-element': 'error' }
    }).map((message) => message.messageId ?? message.message);
  }

  it('should leave the global document alone', () => {
    expect(lintWithEspree('document.createElement(\'div\');')).toEqual([]);
  });

  it('should report a local document', () => {
    expect(lintWithEspree('function f(document) { document.createElement(\'div\'); }')).toEqual([MESSAGE_ID]);
  });
});
