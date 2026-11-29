import type { TestCaseError } from '@typescript-eslint/rule-tester';

import { toRuleTesterModule } from '@mnaoumov/typescript-dev-toolkit/linters/eslint-rules/rule-tester-helper';
import { RuleTester } from '@typescript-eslint/rule-tester';
import {
  afterAll,
  describe,
  it
} from 'vitest';

import {
  MESSAGE_ID,
  noMonkeyAroundImport
} from './no-monkey-around-import.ts';

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester();

function error(specifier = 'monkey-around'): TestCaseError<string> {
  return { data: { specifier }, messageId: MESSAGE_ID };
}

ruleTester.run('no-monkey-around-import', toRuleTesterModule(noMonkeyAroundImport), {
  invalid: [
    {
      code: 'import { around } from \'monkey-around\';',
      errors: [error()],
      name: 'a named value import'
    },
    {
      code: 'import { around, type Factory } from \'monkey-around\';',
      errors: [error()],
      name: 'a value import beside a type-only specifier'
    },
    {
      code: 'import \'monkey-around\';',
      errors: [error()],
      name: 'a side-effect import'
    },
    {
      code: 'import { around } from \'monkey-around/dist/index.js\';',
      errors: [error('monkey-around/dist/index.js')],
      name: 'a subpath import'
    },
    {
      code: 'export { around } from \'monkey-around\';',
      errors: [error()],
      name: 'a named re-export'
    },
    {
      code: 'export * from \'monkey-around\';',
      errors: [error()],
      name: 'a re-export of everything'
    },
    {
      code: 'const { around } = await import(\'monkey-around\');',
      errors: [error()],
      name: 'a dynamic import'
    },
    {
      code: 'const { around } = require(`monkey-around`);',
      errors: [error()],
      name: 'a require call with a template literal'
    }
  ],
  valid: [
    {
      code: 'import type { around } from \'monkey-around\'; import { type around as a } from \'monkey-around\';',
      name: 'a type-only import, which emits nothing'
    },
    {
      code: 'export type { around } from \'monkey-around\'; export type * from \'monkey-around\';',
      name: 'a type-only re-export'
    },
    {
      code: 'import { MonkeyAroundComponent } from \'@mnaoumov/obsidian-lib/components/monkey-around-component\'; import \'monkey-around-extra\';',
      name: 'another package'
    },
    {
      code: 'export const value = 1; export { value as alias };',
      name: 'an export without a source'
    },
    {
      // eslint-disable-next-line no-template-curly-in-string -- The fixture is source code holding a template literal.
      code: 'require(name); require(...names); require(); require(42); require(`monkey-${name}`); load(\'monkey-around\'); module.require(\'monkey-around\');',
      name: 'a call that does not statically require the package'
    }
  ]
});
