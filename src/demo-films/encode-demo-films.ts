/**
 * @file
 *
 * Encodes the demo films recorded with {@link startFilm} into an MP4, a GIF and a poster each, ready for a README:
 * draws their pointers, captions and phone layout, encodes with `ffmpeg`, and checks the byte budget, the pixel
 * density, the holds and whether the loop closes.
 *
 * Re-implemented after `obsidian-plugin-dev-kit`'s `src/demo/run.ts` and `src/demo/films.ts` (v0.4.0, aa82d95, MIT,
 * Copyright (c) Dimagious). Its stills publishing and its record of published files are not part of this port.
 */

import { join } from '@mnaoumov/typescript-lib/path';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import process from 'node:process';

import type {
  EncodedFrame,
  FfmpegTool
} from './ffmpeg.ts';
import type {
  BudgetVerdict,
  ByteBudget
} from './film-checks.ts';
import type {
  FilmLayout,
  SvgRenderer
} from './film-compose.ts';
import type { FilmManifest } from './film-manifest.ts';

import {
  buildConcatList,
  createFfmpegTool,
  gifArguments,
  locateFfmpeg,
  mp4Arguments,
  posterArguments,
  rawFrameArguments
} from './ffmpeg.ts';
import {
  budgetVerdict,
  compareFrames,
  DEFAULT_FAIL_BYTE_COUNT,
  DEFAULT_WARN_BYTE_COUNT,
  densityWarnings,
  describeLoopDifference,
  formatByteCount,
  shortHoldWarning
} from './film-checks.ts';
import {
  buildFilmFrameSvgs,
  loadResvgRenderer,
  resolveFilmLayout
} from './film-compose.ts';
import {
  FILM_MANIFEST_FILE_NAME,
  parseFilmManifest
} from './film-manifest.ts';
import {
  PNG_HEADER_BYTE_COUNT,
  readPngSize
} from './png-size.ts';

/**
 * The GIF frames per second when none is given.
 */
export const DEFAULT_GIF_FPS = 10;

/**
 * The GIF palette size when none is given.
 */
export const DEFAULT_GIF_COLOR_COUNT = 128;

/**
 * The widest GIF picked when no width is given: GitHub shows a README about 1000 px wide, so a wider GIF only costs
 * bytes.
 */
export const MAX_AUTO_GIF_WIDTH = 1000;

/**
 * The MP4 frames per second when none is given.
 */
export const DEFAULT_MP4_FPS = 30;

/**
 * Parameters of {@link encodeDemoFilms}.
 */
export interface EncodeDemoFilmsParams {
  /**
   * The byte budget of each output. Defaults to {@link DEFAULT_WARN_BYTE_COUNT} and {@link DEFAULT_FAIL_BYTE_COUNT}.
   */
  readonly budget?: ByteBudget;

  /**
   * The environment {@link locateFfmpeg} reads. Defaults to `process.env`.
   */
  readonly env?: Readonly<Record<string, string | undefined>>;

  /**
   * The `ffmpeg` to run. Defaults to the one {@link locateFfmpeg} finds.
   */
  readonly ffmpeg?: FfmpegTool;

  /**
   * The names of the films to encode. Defaults to every film in {@link filmsFolder}.
   */
  readonly filmNames?: readonly string[];

  /**
   * The folder {@link startFilm} recorded into, with one subfolder per film.
   */
  readonly filmsFolder: string;

  /**
   * The palette size of the GIF, 2 to 256. Defaults to {@link DEFAULT_GIF_COLOR_COUNT}.
   */
  readonly gifColorCount?: number;

  /**
   * The GIF frames per second. Defaults to {@link DEFAULT_GIF_FPS}.
   */
  readonly gifFps?: number;

  /**
   * The GIF width in pixels, never above the frame width. Defaults to the frame width, at most
   * {@link MAX_AUTO_GIF_WIDTH}.
   */
  readonly gifWidth?: number;

  /**
   * The colors, font and title of the composed frames. Defaults to the film theme's colors.
   */
  readonly layout?: Partial<FilmLayout>;

  /**
   * What a loop that does not close does. Defaults to `'warn'`.
   */
  readonly loop?: LoopCheckMode;

  /**
   * The MP4 frames per second. Defaults to {@link DEFAULT_MP4_FPS}.
   */
  readonly mp4Fps?: number;

  /**
   * The folder the outputs go into, as `<name>.mp4`, `<name>.gif` and `<name>.png`.
   */
  readonly outputFolder: string;

  /**
   * The poster width in pixels. Defaults to the GIF width.
   */
  readonly posterWidth?: number;

  /**
   * Renders a composed frame. Defaults to {@link loadResvgRenderer}, loaded only when a frame needs drawing.
   */
  readonly renderSvg?: SvgRenderer;

  /**
   * Whether a desktop film draws its captions in a bar. Defaults to `true`.
   */
  readonly shouldDrawDesktopCaptions?: boolean;

  /**
   * Whether to write the GIF. Defaults to `true`.
   */
  readonly shouldWriteGif?: boolean;

  /**
   * Whether to write the MP4. Defaults to `true`.
   */
  readonly shouldWriteMp4?: boolean;

  /**
   * Whether to write the poster. Defaults to `true`.
   */
  readonly shouldWritePoster?: boolean;
}

/**
 * What {@link encodeDemoFilms} did.
 */
export interface EncodeDemoFilmsResult {
  /**
   * The film folders that cannot be read at all.
   */
  readonly broken: readonly SkippedFilm[];

  /**
   * The `ffmpeg` it ran, or `null` when nothing needed it.
   */
  readonly ffmpegCommand: null | string;

  /**
   * The films it encoded, or tried to.
   */
  readonly films: readonly EncodedFilm[];

  /**
   * The films whose recording did not finish.
   */
  readonly incomplete: readonly SkippedFilm[];
}

/**
 * One encoded film.
 */
export interface EncodedFilm {
  /**
   * What failed. A film with errors may have written some outputs.
   */
  readonly errors: readonly string[];

  /**
   * The film's name.
   */
  readonly name: string;

  /**
   * The files written.
   */
  readonly outputs: readonly FilmOutput[];

  /**
   * What is worth fixing but did not fail.
   */
  readonly warnings: readonly string[];
}

/**
 * The films {@link listFilms} found.
 */
export interface FilmListing {
  /**
   * The film folders that cannot be read.
   */
  readonly broken: SkippedFilm[];

  /**
   * The films ready to encode.
   */
  readonly complete: FilmManifest[];

  /**
   * The films whose recording did not finish.
   */
  readonly incomplete: SkippedFilm[];
}

/**
 * One output file.
 */
export interface FilmOutput {
  /**
   * Its size.
   */
  readonly byteCount: number;

  /**
   * Its path.
   */
  readonly path: string;

  /**
   * How its size stands against the budget.
   */
  readonly verdict: BudgetVerdict;
}

/**
 * The GIF width {@link resolveGifWidth} picked.
 */
export interface GifWidth {
  /**
   * Whether the width given was above the frame width, and so reduced.
   */
  readonly isClamped: boolean;

  /**
   * The width in pixels.
   */
  readonly width: number;
}

/**
 * What a loop that does not close does: a warning, a failure, or nothing.
 */
export type LoopCheckMode = 'fail' | 'off' | 'warn';

/**
 * A film that is not encoded, and why.
 */
export interface SkippedFilm {
  /**
   * The film's folder name.
   */
  readonly name: string;

  /**
   * Why it is not encoded.
   */
  readonly reason: string;
}

interface EncodeJob {
  readonly $arguments: string[];
  readonly fileName: string;
}

interface ResolvedParams {
  readonly budget: ByteBudget;
  readonly gifColorCount: number;
  readonly gifFps: number;
  readonly loop: LoopCheckMode;
  readonly mp4Fps: number;
  readonly params: EncodeDemoFilmsParams;
  readonly shouldWriteGif: boolean;
  readonly shouldWriteMp4: boolean;
  readonly shouldWritePoster: boolean;
}

/**
 * Encodes the recorded films.
 *
 * @param params - The folders and the encode options.
 * @returns What was encoded, skipped and broken.
 * @throws When the films folder is missing, a named film does not exist, or `ffmpeg` cannot run.
 */
export async function encodeDemoFilms(params: EncodeDemoFilmsParams): Promise<EncodeDemoFilmsResult> {
  const { broken, complete, incomplete } = selectFilms(await listFilms(params.filmsFolder), params);
  const resolved = resolveParams(params);
  if (complete.length === 0) {
    return { broken, ffmpegCommand: null, films: [], incomplete };
  }

  let ffmpeg = params.ffmpeg;
  if (!ffmpeg) {
    const location = await locateFfmpeg(params.env ?? process.env);
    ffmpeg = createFfmpegTool(location.command);
  }
  const encoders = await ffmpeg.encoders();
  if (resolved.shouldWriteMp4 && !encoders.includes('libx264')) {
    throw new Error(`${ffmpeg.command} has no libx264 encoder, which the MP4 needs. Install an ffmpeg build with it, or pass --no-mp4.`);
  }

  const getRenderer = createRendererLoader(params.renderSvg);
  await mkdir(params.outputFolder, { recursive: true });
  const films: EncodedFilm[] = [];
  for (const manifest of complete) {
    films.push(await encodeFilm(manifest, resolved, ffmpeg, getRenderer));
  }
  return { broken, ffmpegCommand: ffmpeg.command, films, incomplete };
}
/**
 * Reads every film's manifest under a folder.
 *
 * @param filmsFolder - The folder.
 * @returns The films, sorted by name: complete, incomplete and broken.
 * @throws When the folder is missing.
 */
export async function listFilms(filmsFolder: string): Promise<FilmListing> {
  let entries;
  try {
    entries = await readdir(filmsFolder, { withFileTypes: true });
  } catch (error) {
    throw new Error(`Cannot read the films folder ${filmsFolder}. Record a film with startFilm() first.`, { cause: error });
  }
  const listing: FilmListing = { broken: [], complete: [], incomplete: [] };
  for (const entry of entries.filter((item) => item.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    let manifest: FilmManifest;
    try {
      manifest = parseFilmManifest(await readFile(join(filmsFolder, entry.name, FILM_MANIFEST_FILE_NAME), 'utf-8'));
    } catch (error) {
      // Both a failed read and a failed parse throw an Error.
      listing.broken.push({ name: entry.name, reason: (error as Error).message });
      continue;
    }
    if (manifest.name !== entry.name) {
      listing.broken.push({ name: entry.name, reason: `${FILM_MANIFEST_FILE_NAME} names the film "${manifest.name}", not its folder name.` });
    } else if (!manifest.complete) {
      listing.incomplete.push({ name: entry.name, reason: 'its recording did not finish (the test failed or is still running); run it again.' });
    } else if (manifest.frames.length === 0) {
      listing.incomplete.push({ name: entry.name, reason: 'it has no frames.' });
    } else {
      listing.complete.push(manifest);
    }
  }
  return listing;
}

/**
 * Picks the GIF width: the one given, never above the frame width, else the frame width capped at
 * {@link MAX_AUTO_GIF_WIDTH}.
 *
 * @param requested - The width given, if any.
 * @param frameWidth - The width of the frames.
 * @returns The width, and whether the one given was reduced.
 */
export function resolveGifWidth(requested: number | undefined, frameWidth: number): GifWidth {
  if (requested === undefined) {
    return { isClamped: false, width: Math.min(frameWidth, MAX_AUTO_GIF_WIDTH) };
  }
  return requested > frameWidth ? { isClamped: true, width: frameWidth } : { isClamped: false, width: requested };
}

async function assertFrameFiles(folder: string, manifest: FilmManifest): Promise<void> {
  for (const frame of manifest.frames) {
    let bytes: Uint8Array;
    try {
      bytes = await readFile(join(folder, frame.file));
    } catch (error) {
      throw new Error(`frame ${frame.file} is missing. Record the film again.`, { cause: error });
    }
    const size = readPngSize(bytes.subarray(0, PNG_HEADER_BYTE_COUNT));
    if (size.width !== manifest.width || size.height !== manifest.height) {
      throw new Error(
        `frame ${frame.file} is ${String(size.width)} x ${String(size.height)} px, but the manifest says ${String(manifest.width)} x ${String(manifest.height)}. The frames and the manifest come from different recordings; record the film again.`
      );
    }
  }
}

async function composeFrames(
  manifest: FilmManifest,
  resolved: ResolvedParams,
  folder: string,
  workFolder: string,
  getRenderer: () => Promise<SvgRenderer>
): Promise<EncodedFrame[]> {
  const svgs = await buildFilmFrameSvgs({
    manifest,
    readFrame: async (frame) => await readFile(join(folder, frame.file)),
    ...(resolved.params.layout !== undefined && { layout: resolveFilmLayout(manifest.theme, resolved.params.layout) }),
    ...(resolved.params.shouldDrawDesktopCaptions !== undefined && { shouldDrawDesktopCaptions: resolved.params.shouldDrawDesktopCaptions })
  });
  const frames: EncodedFrame[] = [];
  for (const [index, frame] of manifest.frames.entries()) {
    const svg = svgs[index] ?? null;
    const target = join(workFolder, frame.file);
    if (svg === null) {
      await copyFile(join(folder, frame.file), target);
    } else {
      const render = await getRenderer();
      await writeFile(target, await render(svg));
    }
    frames.push({ file: frame.file, hold: frame.hold });
  }
  return frames;
}

function createRendererLoader(renderSvg: SvgRenderer | undefined): () => Promise<SvgRenderer> {
  let rendererPromise: null | Promise<SvgRenderer> = renderSvg === undefined ? null : Promise.resolve(renderSvg);
  return async function getRenderer(): Promise<SvgRenderer> {
    rendererPromise ??= loadResvgRenderer();
    return await rendererPromise;
  };
}

async function encodeFilm(
  manifest: FilmManifest,
  resolved: ResolvedParams,
  ffmpeg: FfmpegTool,
  getRenderer: () => Promise<SvgRenderer>
): Promise<EncodedFilm> {
  const { params } = resolved;
  const folder = join(params.filmsFolder, manifest.name);
  const errors: string[] = [];
  const warnings: string[] = [...densityWarnings(manifest)];
  const outputs: FilmOutput[] = [];
  const workFolder = await mkdtemp(join(tmpdir(), `obsidian-dev-toolkit-film-${manifest.name}-`));
  try {
    await assertFrameFiles(folder, manifest);
    const frames = await composeFrames(manifest, resolved, folder, workFolder, getRenderer);
    const first = ensureNonNullable(frames[0]);
    const last = ensureNonNullable(frames.at(-1));
    const firstPath = join(workFolder, first.file);
    const size = readPngSize(await readFile(firstPath));
    const listPath = join(workFolder, 'frames.ffconcat');
    await writeFile(listPath, buildConcatList(workFolder, frames));
    const gif = resolveGifWidth(params.gifWidth, size.width);
    if (gif.isClamped) {
      warnings.push(`the GIF width ${String(params.gifWidth)} is above the frame width, so ${String(gif.width)} px is used.`);
    }

    const jobs: EncodeJob[] = [];
    if (resolved.shouldWriteMp4) {
      const fileName = `${manifest.name}.mp4`;
      jobs.push({ $arguments: mp4Arguments({ fps: resolved.mp4Fps, frames, listPath, outputPath: join(workFolder, fileName) }), fileName });
    }
    if (resolved.shouldWriteGif) {
      const fileName = `${manifest.name}.gif`;
      const holdWarning = shortHoldWarning(frames, resolved.gifFps);
      if (holdWarning !== null) {
        warnings.push(holdWarning);
      }
      jobs.push({
        $arguments: gifArguments({
          colors: resolved.gifColorCount,
          fps: resolved.gifFps,
          frames,
          listPath,
          outputPath: join(workFolder, fileName),
          width: gif.width
        }),
        fileName
      });
    }
    if (resolved.shouldWritePoster) {
      const fileName = `${manifest.name}.png`;
      const posterWidth = Math.min(params.posterWidth ?? gif.width, size.width);
      jobs.push({ $arguments: posterArguments({ framePath: firstPath, outputPath: join(workFolder, fileName), width: posterWidth }), fileName });
    }
    for (const job of jobs) {
      await ffmpeg.run(job.$arguments);
      const outputPath = join(params.outputFolder, job.fileName);
      await moveFile(join(workFolder, job.fileName), outputPath);
      const { size: byteCount } = await stat(outputPath);
      const verdict = budgetVerdict(byteCount, resolved.budget);
      outputs.push({ byteCount, path: outputPath, verdict });
      if (verdict === 'fail') {
        errors.push(`${job.fileName} is ${formatByteCount(byteCount)}, above the ${formatByteCount(resolved.budget.failByteCount)} limit.`);
      } else if (verdict === 'warn') {
        warnings.push(`${job.fileName} is ${formatByteCount(byteCount)}, above the ${formatByteCount(resolved.budget.warnByteCount)} warning size.`);
      }
    }

    if (resolved.loop !== 'off' && frames.length > 1) {
      const difference = compareFrames({
        first: await ffmpeg.capture(rawFrameArguments(firstPath)),
        height: size.height,
        second: await ffmpeg.capture(rawFrameArguments(join(workFolder, last.file))),
        width: size.width
      });
      if (difference !== null) {
        (resolved.loop === 'fail' ? errors : warnings).push(describeLoopDifference(difference));
      }
    }
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  } finally {
    await rm(workFolder, { force: true, recursive: true });
  }
  return { errors, name: manifest.name, outputs, warnings };
}

/**
 * Moves a finished file into place. Across volumes a rename is impossible, so the file is copied beside its
 * destination first and renamed from there, which keeps the old file whole until the new one is complete.
 *
 * @param from - The finished file.
 * @param to - Its destination.
 */
async function moveFile(from: string, to: string): Promise<void> {
  try {
    await rename(from, to);
    return;
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EXDEV')) {
      throw error;
    }
  }
  const partial = `${to}.partial`;
  try {
    await copyFile(from, partial);
    await rename(partial, to);
  } finally {
    await rm(partial, { force: true });
  }
}

function resolveParams(params: EncodeDemoFilmsParams): ResolvedParams {
  const resolved: ResolvedParams = {
    budget: params.budget ?? { failByteCount: DEFAULT_FAIL_BYTE_COUNT, warnByteCount: DEFAULT_WARN_BYTE_COUNT },
    gifColorCount: params.gifColorCount ?? DEFAULT_GIF_COLOR_COUNT,
    gifFps: params.gifFps ?? DEFAULT_GIF_FPS,
    loop: params.loop ?? 'warn',
    mp4Fps: params.mp4Fps ?? DEFAULT_MP4_FPS,
    params,
    shouldWriteGif: params.shouldWriteGif ?? true,
    shouldWriteMp4: params.shouldWriteMp4 ?? true,
    shouldWritePoster: params.shouldWritePoster ?? true
  };
  if (!resolved.shouldWriteGif && !resolved.shouldWriteMp4 && !resolved.shouldWritePoster) {
    throw new Error('Nothing to write: the MP4, the GIF and the poster are all turned off.');
  }
  return resolved;
}

function selectFilms(listing: FilmListing, params: EncodeDemoFilmsParams): FilmListing {
  if (params.filmNames === undefined) {
    return listing;
  }
  const names = new Set(params.filmNames);
  const known = new Set([...listing.complete, ...listing.incomplete, ...listing.broken].map((film) => film.name));
  const unknown = [...names].filter((name) => !known.has(name));
  if (unknown.length > 0) {
    throw new Error(`No film named ${unknown.map((name) => `"${name}"`).join(', ')} in ${params.filmsFolder}.`);
  }
  return {
    broken: listing.broken.filter((film) => names.has(film.name)),
    complete: listing.complete.filter((film) => names.has(film.name)),
    incomplete: listing.incomplete.filter((film) => names.has(film.name))
  };
}
