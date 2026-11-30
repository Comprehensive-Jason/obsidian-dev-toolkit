/* eslint-disable no-template-curly-in-string -- The fixtures are source code holding template literals. */
import { toRuleTesterModule } from '@mnaoumov/typescript-dev-toolkit/linters/eslint-rules/rule-tester-helper';
import { RuleTester } from '@typescript-eslint/rule-tester';
import {
  afterAll,
  describe,
  it
} from 'vitest';

import {
  BOLD_COMMAND_NAME_MESSAGE_ID,
  COMMAND_NAME_MESSAGE_ID,
  commandNameAsCodeInUi,
  NEXT_TO_COMMAND_WORD_MESSAGE_ID,
  QUOTED_COMMAND_NAME_MESSAGE_ID,
  SPLIT_COMMAND_NAME_MESSAGE_ID
} from './command-name-as-code-in-ui.ts';

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester();

const BOLD_ERROR = { messageId: BOLD_COMMAND_NAME_MESSAGE_ID };
const COMMAND_NAME_ERROR = { messageId: COMMAND_NAME_MESSAGE_ID };
const NEXT_TO_COMMAND_WORD_ERROR = { messageId: NEXT_TO_COMMAND_WORD_MESSAGE_ID };
const QUOTED_ERROR = { messageId: QUOTED_COMMAND_NAME_MESSAGE_ID };
const SPLIT_ERROR = { messageId: SPLIT_COMMAND_NAME_MESSAGE_ID };

ruleTester.run('command-name-as-code-in-ui', toRuleTesterModule(commandNameAsCodeInUi), {
  invalid: [
    {
      code: 'new Notice(`Run ${command.name} first`);',
      errors: [COMMAND_NAME_ERROR],
      name: 'command.name in a notice'
    },
    {
      code: 'new Notice(`Run ${command?.name} first`);',
      errors: [COMMAND_NAME_ERROR],
      name: 'command?.name in a notice'
    },
    {
      code: 'new Notice(`Run ${this.app.commands.findCommand(id)?.name} first`);',
      errors: [COMMAND_NAME_ERROR],
      name: 'findCommand(...)?.name in a notice'
    },
    {
      code: 'new Notice(\'Run \' + this.openCommand.name); new Notice(cmd.name); new Notice(commandName); el.createSpan({ \'text\': command.name });',
      errors: [COMMAND_NAME_ERROR, COMMAND_NAME_ERROR, COMMAND_NAME_ERROR, COMMAND_NAME_ERROR],
      name: 'command objects and command-name identifiers, concatenated or alone, and a string-literal text key'
    },
    {
      code: 'setting.setDesc(`Opens with ${OPEN_DEMO_VAULT_COMMAND_NAME}.`); el.setText(`See ${constants.SHOW_COMMAND_NAME}`);',
      errors: [COMMAND_NAME_ERROR, COMMAND_NAME_ERROR],
      name: 'a constant used as a command name'
    },
    {
      code: 'el.createEl(\'b\', { text: OPEN_DEMO_VAULT_COMMAND_NAME });',
      errors: [BOLD_ERROR],
      name: 'a command-name constant in a bold element'
    },
    {
      code: 'el.createEl(\'strong\', { text: \'Dataview: Rebuild index\' }); el.createEl(\'b\', { text: `Run Dataview: ${x}` });',
      errors: [BOLD_ERROR, BOLD_ERROR],
      name: 'a Plugin: Command string in a bold element'
    },
    {
      code: 'el.createEl(\'b\', { text: \'C++ (beta): Compile\' });',
      errors: [BOLD_ERROR],
      name: 'a project-added plugin name holding regular expression characters',
      options: [{ additionalPluginNames: ['C++ (beta)'] }]
    },
    {
      code: 'el.appendText(`The command ${name} is missing`); el.appendText(`Run the \'${name}\' command`); new Notice(\'Run command \' + label);',
      errors: [NEXT_TO_COMMAND_WORD_ERROR, NEXT_TO_COMMAND_WORD_ERROR, NEXT_TO_COMMAND_WORD_ERROR],
      name: 'a value next to the word command'
    },
    {
      code: 'new Notice(`command ${name} command`); new Notice(`The command ${command.name}`);',
      errors: [NEXT_TO_COMMAND_WORD_ERROR, COMMAND_NAME_ERROR],
      name: 'a value reported once even when it touches the word twice or is a command name'
    },
    {
      code: 'new Notice(\'Run the \\\'Open note\\\' command\'); setting.setDesc(\'Use the command "Open note".\'); el.createDiv({ text: \'Use “Open note” command\' });',
      errors: [QUOTED_ERROR, QUOTED_ERROR, QUOTED_ERROR],
      name: 'a name quoted next to the word command'
    },
    {
      code: 'new Notice(ok ? `Run ${command.name}` : \'Run the "X" command\');',
      errors: [COMMAND_NAME_ERROR, QUOTED_ERROR],
      name: 'both branches of a conditional'
    },
    {
      code: 'this.titleEl.setText(`Undoing ${this.commandName}`); this.setTitle(\'Run \' + command.name);',
      errors: [COMMAND_NAME_ERROR, COMMAND_NAME_ERROR],
      name: 'a title that mentions a command name among other text'
    },
    {
      code: 'appendCodeBlock(fragment, \'Dataview\'); fragment.appendText(\': Rebuild index\');',
      errors: [SPLIT_ERROR],
      name: 'the half-span shape with a plugin name literal'
    },
    {
      code: 'function f() { appendCodeBlock(fragment, this.manifest.name); fragment.appendText(\':  Open\'); appendCodeBlock(fragment, PLUGIN_NAME); fragment.appendText(\': Open\'); appendCodeBlock(fragment, plugin?.manifest.name); fragment.appendText(\': Open\'); }',
      errors: [SPLIT_ERROR, SPLIT_ERROR, SPLIT_ERROR],
      name: 'the half-span shape with a plugin name expression'
    }
  ],
  valid: [
    {
      code: 'this.addCommand({ id: \'open\', name: \'Open note\' }); this.addCommand({ id, name: command.name });',
      name: 'a command\'s own name, which cannot hold markup'
    },
    {
      code: 'appendCodeBlock(fragment, \'Dataview: Rebuild index\'); fragment.appendText(\' command rebuilds the index\'); fragment.appendText(\': Rebuild index\');',
      name: 'appendText of the word command after appendCodeBlock, and a colon after a whole command'
    },
    {
      code: 'new Notice(fragment); new Notice(...args); new Notice(); new window.Notice(`${command.name}`); setName(command.name);',
      name: 'a notice without text, another constructor, and a bare function named like a UI method'
    },
    {
      code: 'setting[\'setName\'](command.name); getFactory()(command.name); new Notice(`${getCommandName()} ${file.name} ${name} ${items[0].name} ${getFile().name} ${(a + b).name} ${foo.bar} ${42}`);',
      name: 'a computed callee, and values that are not a command name'
    },
    {
      code: 'new Notice(\'Count: \' - command.name); new Notice(count > 1); new Notice(42); new Notice(`${count} commands ran`);',
      name: 'expressions that are not text, and the word commands'
    },
    {
      code: 'el.createEl(\'p\', { cls: \'x\', [key]: command.name, ...rest }, \'x\'); el.createDiv(command.name); el.createEl(1, { text: \'Dataview: Rebuild\' }); el.createEl(tag, { text: \'Dataview: Rebuild\' }); el.createEl(\'p\', { 1: command.name });',
      name: 'createEl properties other than a plain text key, and tags that are not bold'
    },
    {
      code: 'el.createEl(\'b\', { text: \'Note: Dataview is slow\' }); el.createEl(\'b\', { text: \'MyDataview: Open\' }); el.createDiv({ text: \'Dataview: Open\' });',
      name: 'bold text without a Plugin: Command shape, and that shape in a plain element'
    },
    {
      code: 'el.appendText(name); el.appendText(1); el.appendText(\'Open\'); const x = el.appendText(\': Open\'); if (a) el.appendText(\': Open\');',
      name: 'appendText that is not a command suffix, or not a statement in a block'
    },
    {
      code: 'el.appendText(\': Open\'); { let x; el.appendText(\': Open\'); } { x = 1; el.appendText(\': Open\'); } { notAppendCodeBlock(f, \'Dataview\'); el.appendText(\': Open\'); } { appendCodeBlock(f); el.appendText(\': Open\'); } { appendCodeBlock(f, ...args); el.appendText(\': Open\'); }',
      name: 'appendText of a command suffix with no appendCodeBlock statement right before it'
    },
    {
      code: '{ appendCodeBlock(f, \'Open\'); el.appendText(\': Open\'); } { appendCodeBlock(f, 1); el.appendText(\': Open\'); } { appendCodeBlock(f, a + b); el.appendText(\': Open\'); } { appendCodeBlock(f, settingName); el.appendText(\': Open\'); } { appendCodeBlock(f, file.name); el.appendText(\': Open\'); }',
      name: 'appendCodeBlock of something other than a plugin name'
    },
    {
      code: 'el.createEl(\'b\', { text: \'Dataview: Rebuild\' });',
      name: 'a plugin name the project excludes',
      options: [{ excludedPluginNames: ['Dataview'] }]
    },
    {
      code: 'console.log(`Run ${command.name}`);',
      name: 'a call that does not show UI'
    },
    {
      code: 'new Notice(`Command ${fullCommandId} is not registered`); new Notice(`Command ${COMMAND_ID} failed`); new Notice(`The command ${id}`); new Notice(`The command ${this.command?.id}`);',
      name: 'an id next to the word command'
    },
    {
      code: '{ appendCodeBlock(f, manifest.name); f.appendText(\': turns on the debug messages\'); }',
      name: 'prose after a colon following a plugin name'
    },
    {
      code: 'this.titleEl.setText(BROWSE_SNAPSHOTS_COMMAND_NAME); this.setTitle(this.commandName); modal.setTitle(ok ? command.name : \'Untitled\');',
      name: 'a title that is exactly a command name'
    }
  ]
});
/* eslint-enable no-template-curly-in-string -- The fixtures end here. */
