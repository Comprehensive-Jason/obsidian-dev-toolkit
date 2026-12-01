/**
 * @file
 *
 * The checks `encode-demo-films` runs on a film and its outputs: the byte budget of a file, the pixel density of the
 * frames, holds too short for the GIF to show, and whether the loop closes.
 *
 * Re-implemented after `obsidian-plugin-dev-kit`'s `src/demo/checks.ts` (v0.4.0, aa82d95, MIT, Copyright (c) Dimagious).
 */

import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';

import type { EncodedFrame } from './ffmpeg.ts';
import type { FilmManifest } from './film-manifest.ts';

const KIBIBYTE = 1024;
const MEBIBYTE = KIBIBYTE * KIBIBYTE;
const MAX_NAMED_FRAME_COUNT = 5;
const RGBA_CHANNEL_COUNT = 4;
const FLOAT_EPSILON = 1e-9;
const PERCENT = 100;
const TENTH_OF_PERCENT = 0.1;
const SHARP_SCALE = 2;
const SECONDS_DIGIT_COUNT = 2;
const DEFAULT_WARN_MEBIBYTE_COUNT = 2;
const DEFAULT_FAIL_MEBIBYTE_COUNT = 10;

/**
 * The largest difference per color channel, of 255, that still counts as the same pixel: antialiasing and caret
 * fades stay within a few shades, while a changed label or a toggled control differ by dozens.
 */
export const CHANNEL_TOLERANCE = 8;

/**
 * The default warning size of an output, 2 MiB.
 */
export const DEFAULT_WARN_BYTE_COUNT = DEFAULT_WARN_MEBIBYTE_COUNT * MEBIBYTE;

/**
 * The default failing size of an output, 10 MiB.
 */
export const DEFAULT_FAIL_BYTE_COUNT = DEFAULT_FAIL_MEBIBYTE_COUNT * MEBIBYTE;

/**
 * How a file stands against its {@link ByteBudget}.
 */
export type BudgetVerdict = 'fail' | 'ok' | 'warn';

/**
 * The byte budget of an output.
 */
export interface ByteBudget {
  /**
   * Above this many bytes the output fails.
   */
  readonly failByteCount: number;

  /**
   * Above this many bytes the output warns.
   */
  readonly warnByteCount: number;
}

/**
 * Parameters of {@link compareFrames}.
 */
export interface CompareFramesParams {
  /**
   * The first picture, raw RGBA.
   */
  readonly first: Uint8Array;

  /**
   * The height in pixels.
   */
  readonly height: number;

  /**
   * The second picture, raw RGBA.
   */
  readonly second: Uint8Array;

  /**
   * The largest difference per channel that still matches. Defaults to {@link CHANNEL_TOLERANCE}.
   */
  readonly tolerance?: number;

  /**
   * The width in pixels.
   */
  readonly width: number;
}

/**
 * Where two pictures of the same size differ.
 */
export interface FrameDifference {
  /**
   * The height of the box around every differing pixel.
   */
  readonly height: number;

  /**
   * The share of differing pixels, 0 to 1.
   */
  readonly ratio: number;

  /**
   * The width of the box around every differing pixel.
   */
  readonly width: number;

  /**
   * The left of the box around every differing pixel.
   */
  readonly x: number;

  /**
   * The top of the box around every differing pixel.
   */
  readonly y: number;
}

/**
 * Tells how a file stands against its budget. Exactly the limit is fine.
 *
 * @param byteCount - The file's size.
 * @param budget - The budget.
 * @returns The verdict.
 */
export function budgetVerdict(byteCount: number, budget: ByteBudget): BudgetVerdict {
  if (byteCount > budget.failByteCount) {
    return 'fail';
  }
  return byteCount > budget.warnByteCount ? 'warn' : 'ok';
}

/**
 * Compares two raw RGBA pictures of the same size.
 *
 * @param params - The pictures and their size.
 * @returns `null` when every pixel matches within the tolerance, else the box around the differences.
 * @throws When a buffer is not the size given.
 */
export function compareFrames(params: CompareFramesParams): FrameDifference | null {
  const { first, height, second, width } = params;
  const tolerance = params.tolerance ?? CHANNEL_TOLERANCE;
  const byteCount = width * height * RGBA_CHANNEL_COUNT;
  if (first.length !== byteCount || second.length !== byteCount) {
    throw new Error(
      `Cannot compare frames: expected ${String(byteCount)} bytes of ${String(width)} x ${String(height)} RGBA, got ${String(first.length)} and ${String(second.length)}.`
    );
  }
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  let count = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * RGBA_CHANNEL_COUNT;
      if (!isPixelDifferent(first, second, offset, tolerance)) {
        continue;
      }

      count++;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
  }
  return count === 0 ? null : { height: maxY - minY + 1, ratio: count / (width * height), width: maxX - minX + 1, x: minX, y: minY };
}

/**
 * Finds what is wrong with the pixel density a film was shot at, from its manifest alone.
 *
 * @param manifest - The manifest.
 * @returns The warnings, empty when there are none.
 */
export function densityWarnings(manifest: FilmManifest): string[] {
  const warnings: string[] = [];
  if (manifest.scale < SHARP_SCALE) {
    warnings.push(
      `shot at scale ${String(manifest.scale)}: on a high-density screen the film is shown at twice its size and looks soft. Shoot at scale ${String(SHARP_SCALE)}.`
    );
  }
  const { height, scale, width } = manifest;
  if (width !== null && height !== null && (width % scale !== 0 || height % scale !== 0)) {
    warnings.push(
      `frames are ${String(width)} x ${String(height)} px, not a whole number of CSS pixels at scale ${String(scale)}: the manifest's scale does not match the pictures.`
    );
  }
  return warnings;
}

/**
 * Describes a loop that does not close.
 *
 * @param difference - Where the last frame differs from the first.
 * @returns The warning.
 */
export function describeLoopDifference(difference: FrameDifference): string {
  const percent = difference.ratio * PERCENT;
  const share = percent < TENTH_OF_PERCENT ? 'under 0.1' : percent.toFixed(1);
  return `loop does not close: the last frame differs from the first in a ${String(difference.width)} x ${String(difference.height)} px area at (${String(difference.x)}, ${String(difference.y)}), ${share}% of the pixels, so the GIF jumps when it repeats. End the film where it began, or pass --loop=off if the jump is intended.`;
}

/**
 * Formats a size: `340 KB`, or `1.4 MB` from a mebibyte up.
 *
 * @param byteCount - The size.
 * @returns The text.
 */
export function formatByteCount(byteCount: number): string {
  return byteCount >= MEBIBYTE ? `${(byteCount / MEBIBYTE).toFixed(1)} MB` : `${String(Math.max(1, Math.round(byteCount / KIBIBYTE)))} KB`;
}

/**
 * Finds the frames held for less than one GIF frame, which the GIF can skip.
 *
 * @param frames - The frames.
 * @param gifFps - The GIF's frames per second.
 * @returns The warning, or `null` when every frame is held long enough.
 */
export function shortHoldWarning(frames: readonly EncodedFrame[], gifFps: number): null | string {
  const frameSeconds = 1 / gifFps;
  const shortFrames = frames.filter((frame) => frame.hold < frameSeconds - FLOAT_EPSILON);
  if (shortFrames.length === 0) {
    return null;
  }
  const named = shortFrames.slice(0, MAX_NAMED_FRAME_COUNT).map((frame) => `${frame.file} (${String(frame.hold)} s)`);
  const more = shortFrames.length > named.length ? ` and ${String(shortFrames.length - named.length)} more` : '';
  const isOne = shortFrames.length === 1;
  return `frame${isOne ? '' : 's'} ${named.join(', ')}${more} ${isOne ? 'is' : 'are'} held for less than one GIF frame (${frameSeconds.toFixed(SECONDS_DIGIT_COUNT)} s at ${String(gifFps)} fps), so the GIF can skip ${isOne ? 'it' : 'them'}. Hold ${isOne ? 'it' : 'them'} longer, or raise --gif-fps.`;
}

function isPixelDifferent(first: Uint8Array, second: Uint8Array, offset: number, tolerance: number): boolean {
  for (let channel = 0; channel < RGBA_CHANNEL_COUNT; channel++) {
    if (Math.abs(ensureNonNullable(first[offset + channel]) - ensureNonNullable(second[offset + channel])) > tolerance) {
      return true;
    }
  }
  return false;
}
