import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  afterEach,
  describe,
  expect,
  it
} from 'vitest';

import {
  getCommandNames,
  getProjectCommandNames
} from './command-names.ts';
import { OBSIDIAN_CORE_COMMAND_NAMES } from './obsidian-command-names.ts';

const folders: string[] = [];

function createProject(files: Record<string, string>): string {
  const folder = mkdtempSync(join(tmpdir(), 'command-names-'));
  folders.push(folder);
  for (const [path, content] of Object.entries(files)) {
    const filePath = join(folder, path);
    mkdirSync(join(filePath, '..'), { recursive: true });
    writeFileSync(filePath, content);
  }
  return folder;
}

describe('getCommandNames', () => {
  afterEach(() => {
    for (const folder of folders.splice(0)) {
      rmSync(folder, { force: true, recursive: true });
    }
  });

  it('should hold the core commands, the added ones, less the excluded ones', () => {
    const cwd = createProject({});
    const names = getCommandNames({ additionalCommandNames: ['My: Go'], cwd, excludedCommandNames: ['Toggle bold'] });
    expect(names).toContain('Toggle italic');
    expect(names).toContain('My: Go');
    expect(names).not.toContain('Toggle bold');
    expect(names).toHaveLength(OBSIDIAN_CORE_COMMAND_NAMES.length);
  });

  it('should read the project\'s own commands from its command source files', () => {
    const cwd = createProject({
      'manifest.json': '{"name":"My Plugin"}',
      'src/commands/merge-command.test.ts': 'const x = { name: \'Not this\' };',
      'src/commands/merge-command.ts': 'super({ icon: \'merge\', id: \'merge\', name: \'Merge files\' });\nconst y = { commandName: "Reorder items..." };\nconst z = { name: \'lower case\' };',
      'src/main.ts': 'this.addCommand({ name: \'Outside a command file\' });',
      'src/types.d.ts': 'declare const command: { name: \'Declared\' };'
    });
    expect(getProjectCommandNames(cwd)).toEqual(['My Plugin: Merge files', 'My Plugin: Reorder items...']);
    expect(getProjectCommandNames(cwd)).toBe(getProjectCommandNames(cwd));
  });

  it('should read no project commands without a manifest name or a source folder', () => {
    expect(getProjectCommandNames(createProject({ 'src/command.ts': 'const x = { name: \'Go\' };' }))).toEqual([]);
    expect(getProjectCommandNames(createProject({ 'manifest.json': '{"name":"My Plugin"}' }))).toEqual([]);
  });
});
