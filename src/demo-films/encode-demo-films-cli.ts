/**
 * @file
 *
 * The `encode-demo-films` command: reads its arguments, runs {@link encodeDemoFilms}, prints what it wrote and what
 * to fix, and turns the result into an exit code.
 */

import process from 'node:process';
import { parseArgs } from 'node:util';

import type {
  EncodeDemoFilmsParams,
  EncodeDemoFilmsResult,
  LoopCheckMode
} from './encode-demo-films.ts';
import type { ByteBudget } from './film-checks.ts';

import { encodeDemoFilms } from './encode-demo-films.ts';
import { formatByteCount } from './film-checks.ts';

const LOOP_MODES: readonly LoopCheckMode[] = ['fail', 'off', 'warn'];
const MAX_GIF_COLOR_COUNT = 256;
const MAX_FPS = 60;
const KIBIBYTE = 1024;
const MIN_WIDTH = 2;
const MIN_GIF_COLOR_COUNT = 2;

/**
 * The films folder when `--films` is not given.
 */
export const DEFAULT_FILMS_FOLDER = 'demo-films';

/**
 * The output folder when `--out` is not given.
 */
export const DEFAULT_FILMS_OUTPUT_FOLDER = 'docs/media';

/**
 * What {@link formatEncodeDemoFilmsResult} prints.
 */
export interface FormattedEncodeDemoFilmsResult {
  /**
   * The exit code.
   */
  readonly exitCode: number;

  /**
   * The lines for stderr.
   */
  readonly stderr: readonly string[];

  /**
   * The lines for stdout.
   */
  readonly stdout: readonly string[];
}

/**
 * Turns the result into the lines to print and the exit code.
 *
 * @param result - What {@link encodeDemoFilms} did.
 * @returns The lines for stdout, the lines for stderr, and the exit code: `1` when a film failed or is broken, or
 *   nothing was encoded.
 */
export function formatEncodeDemoFilmsResult(result: EncodeDemoFilmsResult): FormattedEncodeDemoFilmsResult {
  const stdout: string[] = [];
  const stderr: string[] = [];
  if (result.ffmpegCommand !== null) {
    stdout.push(`ffmpeg: ${result.ffmpegCommand}`);
  }
  for (const film of result.films) {
    for (const output of film.outputs) {
      stdout.push(`${film.name}: wrote ${output.path} (${formatByteCount(output.byteCount)})`);
    }
    for (const warning of film.warnings) {
      stderr.push(`${film.name}: warning: ${warning}`);
    }
    for (const error of film.errors) {
      stderr.push(`${film.name}: error: ${error}`);
    }
  }
  for (const film of result.incomplete) {
    stderr.push(`${film.name}: skipped: ${film.reason}`);
  }
  for (const film of result.broken) {
    stderr.push(`${film.name}: error: ${film.reason}`);
  }
  const failedCount = result.films.filter((film) => film.errors.length > 0).length + result.broken.length;
  if (result.films.length === 0) {
    stderr.push('No complete film to encode. Record one with startFilm() in an integration test, and call finish() at its end.');
  }
  const isFailure = failedCount > 0 || result.films.length === 0;
  const encodedCount = result.films.filter((film) => film.errors.length === 0).length;
  stdout.push(`Encoded ${String(encodedCount)} of ${String(result.films.length + result.broken.length)} film(s).`);
  return { exitCode: isFailure ? 1 : 0, stderr, stdout };
}

/**
 * Parses the command line of `encode-demo-films`.
 *
 * @param $arguments - The arguments, without the node and script paths.
 * @returns The {@link EncodeDemoFilmsParams}.
 * @throws When an argument is unknown or out of range.
 */
export function parseEncodeDemoFilmsArguments($arguments: string[]): EncodeDemoFilmsParams {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    // eslint-disable-next-line unicorn/name-replacements -- `args` is the option name Node's `parseArgs` reads.
    args: $arguments,
    options: {
      'fail-kb': { type: 'string' },
      'films': { type: 'string' },
      'gif-colors': { type: 'string' },
      'gif-fps': { type: 'string' },
      'gif-width': { type: 'string' },
      'loop': { type: 'string' },
      'mp4-fps': { type: 'string' },
      'no-captions': { type: 'boolean' },
      'no-gif': { type: 'boolean' },
      'no-mp4': { type: 'boolean' },
      'no-poster': { type: 'boolean' },
      'out': { type: 'string' },
      'poster-width': { type: 'string' },
      'title': { type: 'string' },
      'warn-kb': { type: 'string' }
    }
  });

  const loop = values.loop;
  if (loop !== undefined && !(LOOP_MODES as readonly string[]).includes(loop)) {
    throw new Error(`--loop must be one of ${LOOP_MODES.join(', ')}, got "${loop}".`);
  }
  const budget = parseBudget(values['warn-kb'], values['fail-kb']);
  const gifColorCount = parseIntegerOption(values['gif-colors'], '--gif-colors', MIN_GIF_COLOR_COUNT, MAX_GIF_COLOR_COUNT);
  const gifFps = parseIntegerOption(values['gif-fps'], '--gif-fps', 1, MAX_FPS);
  const gifWidth = parseIntegerOption(values['gif-width'], '--gif-width', MIN_WIDTH, Number.MAX_SAFE_INTEGER);
  const mp4Fps = parseIntegerOption(values['mp4-fps'], '--mp4-fps', 1, MAX_FPS);
  const posterWidth = parseIntegerOption(values['poster-width'], '--poster-width', MIN_WIDTH, Number.MAX_SAFE_INTEGER);

  return {
    filmsFolder: values.films ?? DEFAULT_FILMS_FOLDER,
    outputFolder: values.out ?? DEFAULT_FILMS_OUTPUT_FOLDER,
    ...(positionals.length > 0 && { filmNames: positionals }),
    ...(budget !== null && { budget }),
    ...(gifColorCount !== null && { gifColorCount }),
    ...(gifFps !== null && { gifFps }),
    ...(gifWidth !== null && { gifWidth }),
    ...(loop !== undefined && { loop: loop as LoopCheckMode }),
    ...(mp4Fps !== null && { mp4Fps }),
    ...(posterWidth !== null && { posterWidth }),
    ...parseToggles(values)
  };
}

/**
 * Runs `encode-demo-films`.
 *
 * @param $arguments - The arguments, without the node and script paths.
 * @returns A {@link Promise} that resolves to the exit code: `0` when every film encoded within its budget, `1`
 *   otherwise, with the reasons on stderr.
 */
export async function runEncodeDemoFilmsCli($arguments: string[]): Promise<number> {
  try {
    const formatted = formatEncodeDemoFilmsResult(await encodeDemoFilms(parseEncodeDemoFilmsArguments($arguments)));
    for (const line of formatted.stdout) {
      process.stdout.write(`${line}\n`);
    }
    for (const line of formatted.stderr) {
      process.stderr.write(`${line}\n`);
    }
    return formatted.exitCode;
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}

function parseBudget(warnText: string | undefined, failText: string | undefined): ByteBudget | null {
  const warnKb = parseIntegerOption(warnText, '--warn-kb', 1, Number.MAX_SAFE_INTEGER);
  const failKb = parseIntegerOption(failText, '--fail-kb', 1, Number.MAX_SAFE_INTEGER);
  if (warnKb === null && failKb === null) {
    return null;
  }
  if (warnKb === null || failKb === null) {
    throw new Error('--warn-kb and --fail-kb go together.');
  }
  if (warnKb > failKb) {
    throw new Error(`--warn-kb (${String(warnKb)}) must not be above --fail-kb (${String(failKb)}).`);
  }
  return { failByteCount: failKb * KIBIBYTE, warnByteCount: warnKb * KIBIBYTE };
}

function parseIntegerOption(value: string | undefined, name: string, min: number, max: number): null | number {
  if (value === undefined) {
    return null;
  }
  const $number = Number(value);
  if (!Number.isSafeInteger($number) || $number < min || $number > max) {
    throw new Error(`${name} must be a whole number from ${String(min)} to ${String(max)}, got "${value}".`);
  }
  return $number;
}

function parseToggles(values: Readonly<Record<string, boolean | string | undefined>>): Partial<EncodeDemoFilmsParams> {
  const title = values['title'];
  return {
    ...(typeof title === 'string' && { layout: { title: title.replaceAll(String.raw`\n`, '\n') } }),
    ...(values['no-captions'] === true && { shouldDrawDesktopCaptions: false }),
    ...(values['no-gif'] === true && { shouldWriteGif: false }),
    ...(values['no-mp4'] === true && { shouldWriteMp4: false }),
    ...(values['no-poster'] === true && { shouldWritePoster: false })
  };
}
