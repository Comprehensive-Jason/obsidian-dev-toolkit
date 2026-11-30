/**
 * @file
 *
 * The command names the markdownlint rule `command-name-as-code` knows, exactly as the command palette shows them.
 *
 * A command name in text is ONE code span over the whole `Plugin: Command` string. The rule can tell a
 * `<plugin name>: <Command>` shape from the plugin names alone, but where the command ends, and whether a bare
 * `Toggle bold` is a command at all, it can tell only from a list of names. That list is:
 *
 * - Obsidian's own commands, core plugins' included (`obsidian-command-names.ts`);
 * - the project's own commands, `<manifest name>: <name>` for every `name` or `commandName` string property of a source
 *   file whose path holds `command` (best effort: a name built at run time is not seen);
 * - the rule's `additionalCommandNames` option;
 *
 * less its `excludedCommandNames` option, which wins over every source.
 */

import {
  existsSync,
  readdirSync,
  readFileSync
} from 'node:fs';
import {
  join,
  relative
} from 'node:path';

import { OBSIDIAN_CORE_COMMAND_NAMES } from './obsidian-command-names.ts';
import { readManifestName } from './plugin-names.ts';

/**
 * Params for {@link getCommandNames}.
 */
export interface GetCommandNamesParams {
  /**
   * Command names to know on top of the core and project ones.
   */
  readonly additionalCommandNames?: readonly string[] | undefined;

  /**
   * The project root, whose `manifest.json` `name` and `src/` give the project's own commands.
   */
  readonly cwd: string;

  /**
   * Command names to leave out, whichever source adds them.
   */
  readonly excludedCommandNames?: readonly string[] | undefined;
}

/**
 * The separator between a plugin's name and its command's name.
 */
export const COMMAND_PREFIX_SEPARATOR = ': ';

/**
 * A `name` or `commandName` property set to a string literal that opens with a capital: a command's display name.
 */
const COMMAND_NAME_PROPERTY_REGEXP = /\b(?:commandName|name)\s*:\s*(?:"[A-Z][^"\n]*"|'[A-Z][^'\n]*')/g;

/**
 * The opening quote of the string literal in a {@link COMMAND_NAME_PROPERTY_REGEXP} match.
 */
const QUOTE_REGEXP = /["']/;

/**
 * A source file that may declare a command: TypeScript or JavaScript, not a test and not a declaration file.
 */
const SOURCE_FILE_REGEXP = /^(?!.*\.(?:d|test|spec)\.[cm]?[jt]sx?$).*\.[cm]?[jt]sx?$/;

/**
 * The cached project command names, by project root: a markdownlint run calls the rule once per file.
 */
const projectCommandNamesCache = new Map<string, readonly string[]>();

/**
 * Builds the list of command names a project knows: Obsidian's own, the project's own, and any the project adds, less
 * any it excludes.
 *
 * @param params - The {@link GetCommandNamesParams}.
 * @returns The names, without duplicates.
 */
export function getCommandNames(params: GetCommandNamesParams): string[] {
  const names = new Set([...OBSIDIAN_CORE_COMMAND_NAMES, ...getProjectCommandNames(params.cwd), ...(params.additionalCommandNames ?? [])]);
  for (const name of params.excludedCommandNames ?? []) {
    names.delete(name);
  }
  return [...names];
}

/**
 * Reads the project's own command names from its source: `<manifest name>: <name>` for every `name` or `commandName`
 * string property, opening with a capital, of a source file under `src/` whose path holds `command`.
 *
 * @param cwd - The project root.
 * @returns The names, or none when the project has no `manifest.json` name or no `src/` folder.
 */
export function getProjectCommandNames(cwd: string): readonly string[] {
  const cached = projectCommandNamesCache.get(cwd);
  if (cached) {
    return cached;
  }

  const names = readProjectCommandNames(cwd);
  projectCommandNamesCache.set(cwd, names);
  return names;
}

/**
 * Reads the project's own command names, uncached.
 *
 * @param cwd - The project root.
 * @returns The names.
 */
function readProjectCommandNames(cwd: string): readonly string[] {
  const pluginName = readManifestName(cwd);
  const sourceFolder = join(cwd, 'src');
  if (!pluginName || !existsSync(sourceFolder)) {
    return [];
  }

  const names = new Set<string>();
  for (const entry of readdirSync(sourceFolder, { recursive: true, withFileTypes: true })) {
    const filePath = join(entry.parentPath, entry.name);
    if (!entry.isFile() || !SOURCE_FILE_REGEXP.test(entry.name) || !/command/i.test(relative(sourceFolder, filePath))) {
      continue;
    }

    for (const match of readFileSync(filePath, 'utf-8').matchAll(COMMAND_NAME_PROPERTY_REGEXP)) {
      const literal = match[0].slice(match[0].search(QUOTE_REGEXP));
      names.add(`${pluginName}${COMMAND_PREFIX_SEPARATOR}${literal.slice(1, -1)}`);
    }
  }
  return [...names];
}
