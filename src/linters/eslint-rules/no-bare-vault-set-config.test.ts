import { toRuleTesterModule } from '@mnaoumov/typescript-dev-toolkit/linters/eslint-rules/rule-tester-helper';
import { RuleTester } from '@typescript-eslint/rule-tester';
import {
  afterAll,
  describe,
  it
} from 'vitest';

import {
  MESSAGE_ID,
  noBareVaultSetConfig
} from './no-bare-vault-set-config.ts';

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester();

ruleTester.run('no-bare-vault-set-config', toRuleTesterModule(noBareVaultSetConfig), {
  invalid: [
    {
      code: 'await evalInObsidian({ fn: ({ app }) => { app.vault.setConfig(\'spellcheck\', true); } });',
      errors: [{ column: 53, messageId: MESSAGE_ID }],
      name: 'app.vault.setConfig inside an evalInObsidian closure'
    },
    {
      code: 'this.app.vault.setConfig(\'theme\', \'obsidian\');',
      errors: [{ messageId: MESSAGE_ID }],
      name: 'a longer receiver chain'
    },
    {
      code: 'const { vault } = app;\nvault.setConfig(\'readableLineLength\', false);',
      errors: [{ messageId: MESSAGE_ID }],
      name: 'a destructured vault'
    },
    {
      code: 'app[\'vault\'][\'setConfig\'](\'theme\', \'moonstone\');\napp.vault?.setConfig(\'theme\', \'moonstone\');\napp.vault!.setConfig(\'theme\', \'moonstone\');',
      errors: [{ messageId: MESSAGE_ID }, { messageId: MESSAGE_ID }, { messageId: MESSAGE_ID }],
      name: 'computed members, optional chaining and a non-null assertion'
    }
  ],
  valid: [
    {
      code: 'const override = await lib.useVaultConfig({ values: { spellcheck: true } });\ntry {\n  run();\n} finally {\n  await override.restore();\n}',
      name: 'lib.useVaultConfig with a restore'
    },
    {
      code: 'await lib.withVaultConfig({ callback: () => run(), values: { theme: \'obsidian\' } });',
      name: 'lib.withVaultConfig'
    },
    {
      code: 'vi.setConfig({ testTimeout: 60_000 });\nconfig.setConfig(\'theme\', \'obsidian\');',
      name: 'a setConfig on another receiver'
    },
    {
      code: 'app.vault.getConfig(\'theme\');\napp.vault[method](\'theme\', \'obsidian\');\napp[key].setConfig(\'theme\', \'obsidian\');\nsetConfig(\'theme\', \'obsidian\');\ngetVault().setConfig(\'theme\', \'obsidian\');',
      name: 'another vault method, a dynamic member, a dynamic receiver, a plain call or a call result'
    },
    {
      code: 'class Probe {\n  #vault = app.vault;\n  run(): void {\n    this.#vault.setConfig(\'theme\', \'obsidian\');\n  }\n}',
      name: 'a private field receiver, whose name is not read'
    }
  ]
});
