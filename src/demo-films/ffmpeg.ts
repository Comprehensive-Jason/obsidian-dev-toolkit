/**
 * @file
 *
 * Runs `ffmpeg` for `encode-demo-films`: finds it, and builds the arguments of the MP4, GIF, poster and raw-frame
 * encodes from a film's frames.
 *
 * Re-implemented after `obsidian-plugin-dev-kit`'s `src/demo/ffmpeg.ts` and `src/demo/ffmpeg-run.ts` (v0.4.0, aa82d95,
 * MIT, Copyright (c) Dimagious).
 */

import { join } from '@mnaoumov/typescript-lib/path';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { execFile } from 'node:child_process';

/**
 * The environment variable that points `encode-demo-films` at an `ffmpeg` binary instead of the one on `PATH`.
 */
export const FFMPEG_ENV_NAME = 'OBSIDIAN_DEV_TOOLKIT_FFMPEG';

/**
 * How long one encode may run before `ffmpeg` is killed, in milliseconds: a long film at scale 2 takes a minute or
 * two, so ten minutes means it is stuck.
 */
export const FFMPEG_ENCODE_TIMEOUT_IN_MILLISECONDS = 600_000;

const PROBE_TIMEOUT_IN_MILLISECONDS = 30_000;
const KIBIBYTE = 1024;
const MAX_OUTPUT_MEBIBYTE_COUNT = 512;
const MAX_OUTPUT_BYTE_COUNT = MAX_OUTPUT_MEBIBYTE_COUNT * KIBIBYTE * KIBIBYTE;
const HOLD_DIGIT_COUNT = 3;
const MILLISECONDS_PER_SECOND = 1000;
const STDERR_TAIL_LINE_COUNT = 8;
const COMMON_ARGUMENTS = ['-hide_banner', '-v', 'error', '-y'];

/**
 * Makes `ffmpeg` read the next input as one picture, even when its path holds `%d`.
 */
const SINGLE_IMAGE_ARGUMENTS = ['-f', 'image2', '-pattern_type', 'none'];

/**
 * A frame as the encodes see it: a PNG and how long it is shown.
 */
export interface EncodedFrame {
  /**
   * The PNG's file name, relative to the folder passed with it.
   */
  readonly file: string;

  /**
   * How long it is shown, in seconds.
   */
  readonly hold: number;
}

/**
 * The `ffmpeg` {@link locateFfmpeg} found.
 */
export interface FfmpegLocation {
  /**
   * The command.
   */
  readonly command: string;

  /**
   * The first line of its version output.
   */
  readonly version: string;
}

/**
 * What `encode-demo-films` needs from `ffmpeg`. Tests replace it.
 */
export interface FfmpegTool {
  /**
   * Runs `ffmpeg` and returns its stdout.
   *
   * @param $arguments - The arguments.
   * @returns Its stdout.
   */
  readonly capture: ($arguments: readonly string[]) => Promise<Uint8Array>;

  /**
   * The command that runs, for messages.
   */
  readonly command: string;

  /**
   * Returns the text of `ffmpeg -encoders`.
   *
   * @returns The list of encoders.
   */
  readonly encoders: () => Promise<string>;

  /**
   * Runs `ffmpeg`. A non-zero exit, or any error printed to stderr, throws with the end of its stderr.
   *
   * @param $arguments - The arguments.
   */
  readonly run: ($arguments: readonly string[]) => Promise<void>;
}

/**
 * Parameters of {@link gifArguments}.
 */
export interface GifArgumentsParams {
  /**
   * The palette size, 2 to 256.
   */
  readonly colors: number;

  /**
   * Frames per second the film is sampled at.
   */
  readonly fps: number;

  /**
   * The frames.
   */
  readonly frames: readonly EncodedFrame[];

  /**
   * The concat list file.
   */
  readonly listPath: string;

  /**
   * The output file.
   */
  readonly outputPath: string;

  /**
   * The width in pixels.
   */
  readonly width: number;
}

/**
 * Parameters of {@link mp4Arguments}.
 */
export interface Mp4ArgumentsParams {
  /**
   * Frames per second of the video.
   */
  readonly fps: number;

  /**
   * The frames.
   */
  readonly frames: readonly EncodedFrame[];

  /**
   * The concat list file.
   */
  readonly listPath: string;

  /**
   * The output file.
   */
  readonly outputPath: string;
}

/**
 * Parameters of {@link posterArguments}.
 */
export interface PosterArgumentsParams {
  /**
   * The picture the poster is made from.
   */
  readonly framePath: string;

  /**
   * The output file.
   */
  readonly outputPath: string;

  /**
   * The width in pixels.
   */
  readonly width: number;
}

/**
 * Builds the concat demuxer list of a film: each frame with its own duration.
 *
 * The demuxer ignores the duration of the last entry unless that file is listed once more, so the last frame is
 * repeated, and the encodes pass `-t <total hold>` to cut the film back to the sum of the holds. Every entry sets
 * `option pattern_type none`, because the image2 demuxer each entry is opened with would read a `%d` in its path as a
 * numbered sequence; the command-line `-pattern_type none` does not reach the entries.
 *
 * @param folder - The folder holding the frames.
 * @param frames - The frames.
 * @returns The text of the list.
 * @throws When there are no frames.
 */
export function buildConcatList(folder: string, frames: readonly EncodedFrame[]): string {
  const last = frames.at(-1);
  if (last === undefined) {
    throw new Error('Cannot encode a film with no frames.');
  }
  const lines = ['ffconcat version 1.0'];
  for (const frame of frames) {
    lines.push(`file ${quoteConcatPath(join(folder, frame.file))}`, 'option pattern_type none', `duration ${frame.hold.toFixed(HOLD_DIGIT_COUNT)}`);
  }
  lines.push(`file ${quoteConcatPath(join(folder, last.file))}`, 'option pattern_type none');
  return `${lines.join('\n')}\n`;
}

/**
 * Creates the {@link FfmpegTool} that runs a real `ffmpeg`.
 *
 * @param command - The `ffmpeg` command.
 * @param timeoutInMilliseconds - How long one encode may run. Defaults to {@link FFMPEG_ENCODE_TIMEOUT_IN_MILLISECONDS}.
 * @returns The tool.
 */
export function createFfmpegTool(command: string, timeoutInMilliseconds = FFMPEG_ENCODE_TIMEOUT_IN_MILLISECONDS): FfmpegTool {
  return {
    capture: async ($arguments): Promise<Uint8Array> => await execFfmpeg(command, $arguments, timeoutInMilliseconds, false),
    command,
    encoders: async (): Promise<string> => new TextDecoder().decode(await execFfmpeg(command, ['-hide_banner', '-encoders'], PROBE_TIMEOUT_IN_MILLISECONDS, false)),
    run: async ($arguments): Promise<void> => {
      await execFfmpeg(command, $arguments, timeoutInMilliseconds, true);
    }
  };
}

/**
 * Builds the arguments of the GIF encode: its own palette, spent on what moves (`stats_mode=diff`), and Bayer
 * dithering, which stays small on a flat interface.
 *
 * @param params - The encode's parameters.
 * @returns The arguments.
 */
export function gifArguments(params: GifArgumentsParams): string[] {
  const filter = `fps=${String(params.fps)},scale=${String(params.width)}:-1:flags=lanczos,split[a][b];`
    + `[a]palettegen=max_colors=${String(params.colors)}:stats_mode=diff[p];`
    + '[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle';
  return [...COMMON_ARGUMENTS, ...concatInputArguments(params.listPath, params.frames), '-vf', filter, '-loop', '0', params.outputPath];
}

/**
 * Finds the `ffmpeg` command: {@link FFMPEG_ENV_NAME} when set, which must then work, otherwise `ffmpeg` on `PATH`.
 *
 * @param env - The environment.
 * @param probe - Runs `<command> -version`; defaults to running it for real.
 * @returns The command and the first line of its version output.
 * @throws When the command cannot run.
 */
export async function locateFfmpeg(
  env: Readonly<Record<string, string | undefined>>,
  probe: (command: string) => Promise<string> = probeFfmpeg
): Promise<FfmpegLocation> {
  const fromEnv = env[FFMPEG_ENV_NAME];
  const isExplicit = fromEnv !== undefined && fromEnv !== '';
  const command = isExplicit ? fromEnv : 'ffmpeg';
  try {
    return { command, version: await probe(command) };
  } catch (error) {
    const reason = firstLine(error instanceof Error ? error.message : String(error));
    if (isExplicit) {
      throw new Error(`${FFMPEG_ENV_NAME}=${fromEnv} cannot run (${reason}). Point it at a working ffmpeg binary, or unset it to use PATH.`, {
        cause: error
      });
    }
    throw new Error(
      `ffmpeg was not found on PATH (${reason}). Install it (Windows: winget install ffmpeg; macOS: brew install ffmpeg; Debian or Ubuntu: sudo apt install ffmpeg), or set ${FFMPEG_ENV_NAME} to the binary.`,
      { cause: error }
    );
  }
}

/**
 * Builds the arguments of the MP4 encode: x264 in yuv420p, the format every browser and phone plays, even dimensions,
 * and the moov atom first so it starts playing before it is downloaded.
 *
 * @param params - The encode's parameters.
 * @returns The arguments.
 */
export function mp4Arguments(params: Mp4ArgumentsParams): string[] {
  return [
    ...COMMON_ARGUMENTS,
    ...concatInputArguments(params.listPath, params.frames),
    '-vf',
    `fps=${String(params.fps)},scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p`,
    '-c:v',
    'libx264',
    '-crf',
    '20',
    '-preset',
    'slow',
    '-movflags',
    '+faststart',
    '-an',
    params.outputPath
  ];
}

/**
 * Builds the arguments of the poster: one picture at `width`. `-update 1` writes one picture even when the output
 * path holds `%d`.
 *
 * @param params - The poster's parameters.
 * @returns The arguments.
 */
export function posterArguments(params: PosterArgumentsParams): string[] {
  return [
    ...COMMON_ARGUMENTS,
    ...SINGLE_IMAGE_ARGUMENTS,
    '-i',
    params.framePath,
    '-vf',
    `scale=${String(params.width)}:-1:flags=lanczos`,
    '-frames:v',
    '1',
    '-update',
    '1',
    params.outputPath
  ];
}

/**
 * Runs `<command> -version`.
 *
 * @param command - The `ffmpeg` command.
 * @returns The first line of its output.
 */
export async function probeFfmpeg(command: string): Promise<string> {
  const stdout = await execFfmpeg(command, ['-hide_banner', '-version'], PROBE_TIMEOUT_IN_MILLISECONDS, false);
  return firstLine(new TextDecoder().decode(stdout)) || command;
}

/**
 * Builds the arguments that decode one picture to raw RGBA on stdout, for comparing pixels.
 *
 * @param framePath - The picture.
 * @returns The arguments.
 */
export function rawFrameArguments(framePath: string): string[] {
  return [...COMMON_ARGUMENTS, ...SINGLE_IMAGE_ARGUMENTS, '-i', framePath, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'];
}

/**
 * Returns the last non-empty lines of `ffmpeg`'s stderr, where it says what went wrong.
 *
 * @param stderr - The stderr text.
 * @returns Its last {@link STDERR_TAIL_LINE_COUNT} non-empty lines.
 */
export function stderrTail(stderr: string): string {
  return stderr
    .split(/\r?\n/u)
    .filter((line) => line.trim() !== '')
    .slice(-STDERR_TAIL_LINE_COUNT)
    .join('\n');
}

/**
 * Returns how long a film runs: the sum of its holds.
 *
 * @param frames - The frames.
 * @returns The seconds.
 */
export function totalHold(frames: readonly EncodedFrame[]): number {
  return frames.reduce((sum, frame) => sum + frame.hold, 0);
}

function concatInputArguments(listPath: string, frames: readonly EncodedFrame[]): string[] {
  return ['-f', 'concat', '-safe', '0', '-i', listPath, '-t', totalHold(frames).toFixed(HOLD_DIGIT_COUNT)];
}

/**
 * Runs `ffmpeg`. With `isStrict`, a run that exited 0 but printed to stderr fails too: the encodes run at `-v error`,
 * and `ffmpeg` exits 0 after skipping a frame it could not decode, which would ship a film with a missing step.
 *
 * @param command - The command.
 * @param $arguments - The arguments.
 * @param timeoutInMilliseconds - How long it may run.
 * @param isStrict - Whether output on stderr fails a run that exited 0.
 * @returns Its stdout.
 */
async function execFfmpeg(command: string, $arguments: readonly string[], timeoutInMilliseconds: number, isStrict: boolean): Promise<Uint8Array> {
  return await new Promise((resolve, reject) => {
    execFile(
      command,
      [...$arguments],
      { encoding: 'buffer', killSignal: 'SIGKILL', maxBuffer: MAX_OUTPUT_BYTE_COUNT, timeout: timeoutInMilliseconds, windowsHide: true },
      (error, stdout, stderr) => {
        const tail = stderrTail(stderr.toString('utf-8'));
        if (error === null) {
          if (isStrict && tail !== '') {
            reject(new Error(`${command} exited with code 0 but reported errors:\n${tail}`));
            return;
          }
          resolve(new Uint8Array(stdout));
          return;
        }
        const code: unknown = error.code;
        let how: string;
        if (error.killed && error.signal === 'SIGKILL') {
          how = `did not finish in ${String(timeoutInMilliseconds / MILLISECONDS_PER_SECOND)} s and was killed`;
        } else if (typeof code === 'number') {
          how = `exited with code ${String(code)}`;
        } else {
          how = `could not run (${error.message})`;
        }
        reject(new Error(`${command} ${how}${tail === '' ? '.' : `:\n${tail}`}`, { cause: error }));
      }
    );
  });
}

function firstLine(text: string): string {
  return ensureNonNullable(text.split(/\r?\n/u, 1)[0]).trim();
}

function quoteConcatPath(path: string): string {
  return `'${path.replaceAll('\'', '\'\\\'\'')}'`;
}
