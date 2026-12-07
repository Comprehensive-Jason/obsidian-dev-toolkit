import { toRuleTesterModule } from '@mnaoumov/typescript-dev-toolkit/linters/eslint-rules/rule-tester-helper';
import { RuleTester } from '@typescript-eslint/rule-tester';
import {
  afterAll,
  describe,
  it
} from 'vitest';

import {
  MESSAGE_ID,
  preferForEachWindow
} from './prefer-for-each-window.ts';

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester();

ruleTester.run('prefer-for-each-window', toRuleTesterModule(preferForEachWindow), {
  invalid: [
    {
      code: 'this.registerEvent(this.app.workspace.on(\'window-open\', (_workspaceWindow, win) => { listen(win); }));',
      errors: [{ column: 42, messageId: MESSAGE_ID }],
      name: 'a window-open subscription registered on the component'
    },
    {
      code: 'app.workspace.on(\'window-open\', handler);',
      errors: [{ messageId: MESSAGE_ID }],
      name: 'a bare window-open subscription'
    },
    {
      code: 'workspace[\'on\'](`window-open`, handler);',
      errors: [{ messageId: MESSAGE_ID }],
      name: 'a computed on and a template literal event name'
    }
  ],
  valid: [
    {
      code: 'forEachWindow({ app, callback: (win) => listen(win), component: this });',
      name: 'forEachWindow'
    },
    {
      code: 'this.registerEvent(this.app.workspace.on(\'window-close\', handler));',
      name: 'a window-close subscription alone'
    },
    {
      code: 'this.registerEvent(this.app.workspace.on(\'layout-change\', handler));',
      name: 'another workspace event'
    },
    {
      code: 'emitter.once(\'window-open\', handler);\nworkspace.trigger(\'window-open\', workspaceWindow, win);',
      name: 'a method other than on'
    },
    {
      code: 'class Source {\n  #on(eventName: string): void {}\n\n  subscribe(): void {\n    this.#on(\'window-open\');\n  }\n}',
      name: 'a private method named on'
    },
    {
      // eslint-disable-next-line no-template-curly-in-string -- The fixture is source code holding a template literal.
      code: 'workspace.on(eventName, handler);\nworkspace.on(`window-${kind}`, handler);\nworkspace[method](\'window-open\', handler);\nworkspace[0](\'window-open\', handler);\non(\'window-open\', handler);\nworkspace.on();',
      name: 'an event name or method that is not a static string, or no member call'
    }
  ]
});
