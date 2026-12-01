/**
 * @file
 *
 * The manifest of a recorded demo film: what {@link startFilm} writes beside the frames and what
 * `encode-demo-films` reads. One film is one folder holding `frame-0001.png`, `frame-0002.png`... and
 * `manifest.json`.
 *
 * Re-implemented after `obsidian-plugin-dev-kit`'s `src/e2e/demo/manifest.ts` (v0.4.0, aa82d95, MIT, Copyright (c)
 * Dimagious).
 */

/**
 * The file name of a film's manifest, inside the film's folder.
 */
export const FILM_MANIFEST_FILE_NAME = 'manifest.json';

/**
 * The manifest format this version writes and reads.
 */
export const FILM_MANIFEST_VERSION = 1;

/**
 * One frame of a film.
 */
export interface FilmFrame {
  /**
   * The index into {@link FilmManifest.captions} of the step this frame shows, or `null` for none.
   */
  readonly caption: null | number;

  /**
   * The frame's PNG, relative to the film's folder.
   */
  readonly file: string;

  /**
   * How long the frame is shown, in seconds.
   */
  readonly hold: number;

  /**
   * The pointer drawn over the frame, or `null` for none.
   */
  readonly pointer: FilmPointer | null;
}

/**
 * What a film shows: a desktop window, or a phone screen that `encode-demo-films` lays out beside its step list.
 */
export type FilmKind = 'desktop' | 'phone';

/**
 * The manifest of one film.
 */
export interface FilmManifest {
  /**
   * The captions of the film's steps, in order. A frame names one by its index.
   */
  readonly captions: readonly string[];

  /**
   * Whether the recording finished. A film whose test failed or is still running is not encoded.
   */
  readonly complete: boolean;

  /**
   * The frames, in order.
   */
  readonly frames: readonly FilmFrame[];

  /**
   * The height of every frame in pixels, or `null` before the first frame.
   */
  readonly height: null | number;

  /**
   * What the film shows.
   */
  readonly kind: FilmKind;

  /**
   * The film's name, which is also its folder name and the base name of its outputs.
   */
  readonly name: string;

  /**
   * The device pixel ratio the frames were captured at. Pointer positions are in CSS pixels and are multiplied by it.
   */
  readonly scale: number;

  /**
   * The theme the film was shot in, or `null` when unknown.
   */
  readonly theme: FilmTheme | null;

  /**
   * The manifest format, {@link FILM_MANIFEST_VERSION}.
   */
  readonly version: number;

  /**
   * The width of every frame in pixels, or `null` before the first frame.
   */
  readonly width: null | number;
}

/**
 * A pointer drawn over a frame.
 */
export interface FilmPointer {
  /**
   * How it is drawn.
   */
  readonly kind: FilmPointerKind;

  /**
   * The horizontal position, in CSS pixels from the left of the frame.
   */
  readonly x: number;

  /**
   * The vertical position, in CSS pixels from the top of the frame.
   */
  readonly y: number;
}

/**
 * How a pointer is drawn: a mouse cursor, or the ring of a tap.
 */
export type FilmPointerKind = 'cursor' | 'tap';

/**
 * The theme a film was shot in, which picks the colors of the phone layout.
 */
export type FilmTheme = 'dark' | 'light';

const JSON_INDENT = 2;
const FILM_NAME_PATTERN = /^[a-z0-9][a-z0-9-]*$/u;

/**
 * Throws unless a film name can be a folder name and an output base name on every platform.
 *
 * @param name - The film name.
 * @returns The name.
 * @throws When the name is not lowercase letters, digits and dashes, starting with a letter or digit.
 */
export function assertFilmName(name: string): string {
  if (!FILM_NAME_PATTERN.test(name)) {
    throw new Error(`Film name "${name}" must be lowercase letters, digits and dashes, starting with a letter or a digit.`);
  }
  return name;
}

/**
 * Reads a film manifest and checks every field.
 *
 * @param text - The text of `manifest.json`.
 * @returns The manifest.
 * @throws When the text is not JSON or a field is missing or wrong.
 */
export function parseFilmManifest(text: string): FilmManifest {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error(`${FILM_MANIFEST_FILE_NAME} is not JSON: ${String(error)}`, { cause: error });
  }
  const record = asRecord(value, 'the manifest');
  const version = record['version'];
  if (version !== FILM_MANIFEST_VERSION) {
    throw new Error(`${FILM_MANIFEST_FILE_NAME} has version ${String(version)}; this version reads version ${String(FILM_MANIFEST_VERSION)}.`);
  }
  const captions = asArray(record['captions'], 'captions').map((caption, index) => asString(caption, `captions[${String(index)}]`));
  const frames = asArray(record['frames'], 'frames').map((frame, index) => parseFrame(frame, index, captions.length));
  return {
    captions,
    complete: checkBoolean(record['complete'], 'complete'),
    frames,
    height: asNullablePositiveInteger(record['height'], 'height'),
    kind: asOneOf(record['kind'], 'kind', ['desktop', 'phone'] as const),
    name: assertFilmName(asString(record['name'], 'name')),
    scale: asPositiveNumber(record['scale'], 'scale'),
    theme: record['theme'] === null ? null : asOneOf(record['theme'], 'theme', ['dark', 'light'] as const),
    version: FILM_MANIFEST_VERSION,
    width: asNullablePositiveInteger(record['width'], 'width')
  };
}

/**
 * Writes a film manifest as text.
 *
 * @param manifest - The manifest.
 * @returns Its JSON, indented, with a trailing line break.
 */
export function serializeFilmManifest(manifest: FilmManifest): string {
  return `${JSON.stringify(manifest, null, JSON_INDENT)}\n`;
}

function asArray(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) {
    throw new TypeError(`${FILM_MANIFEST_FILE_NAME}: "${what}" must be an array.`);
  }
  return value;
}

function asFiniteNumber(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${FILM_MANIFEST_FILE_NAME}: "${what}" must be a number.`);
  }
  return value;
}

function asNullablePositiveInteger(value: unknown, what: string): null | number {
  if (value === null) {
    return null;
  }
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${FILM_MANIFEST_FILE_NAME}: "${what}" must be a positive whole number or null.`);
  }
  return value;
}

function asOneOf<const Value extends string>(value: unknown, what: string, allowed: readonly Value[]): Value {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    throw new Error(`${FILM_MANIFEST_FILE_NAME}: "${what}" must be one of ${allowed.map((item) => `"${item}"`).join(', ')}.`);
  }
  return value as Value;
}

function asPositiveNumber(value: unknown, what: string): number {
  const $number = asFiniteNumber(value, what);
  if ($number <= 0) {
    throw new Error(`${FILM_MANIFEST_FILE_NAME}: "${what}" must be above 0.`);
  }
  return $number;
}

function asRecord(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${FILM_MANIFEST_FILE_NAME}: ${what} must be an object.`);
  }
  return value as Record<string, unknown>;
}

function asString(value: unknown, what: string): string {
  if (typeof value !== 'string') {
    throw new TypeError(`${FILM_MANIFEST_FILE_NAME}: "${what}" must be a string.`);
  }
  return value;
}

function checkBoolean(value: unknown, what: string): boolean {
  if (typeof value !== 'boolean') {
    throw new TypeError(`${FILM_MANIFEST_FILE_NAME}: "${what}" must be true or false.`);
  }
  return value;
}

function parseFrame(value: unknown, index: number, captionCount: number): FilmFrame {
  const where = `frames[${String(index)}]`;
  const record = asRecord(value, `"${where}"`);
  const caption = record['caption'];
  if (caption !== null && (typeof caption !== 'number' || !Number.isSafeInteger(caption) || caption < 0 || caption >= captionCount)) {
    throw new Error(`${FILM_MANIFEST_FILE_NAME}: "${where}.caption" must be null or the index of one of the ${String(captionCount)} captions.`);
  }
  const file = asString(record['file'], `${where}.file`);
  if (file.includes('/') || file.includes('\\') || !file.endsWith('.png')) {
    throw new Error(`${FILM_MANIFEST_FILE_NAME}: "${where}.file" must be a PNG file name inside the film's folder.`);
  }
  return {
    caption,
    file,
    hold: asPositiveNumber(record['hold'], `${where}.hold`),
    pointer: record['pointer'] === null ? null : parsePointer(record['pointer'], `${where}.pointer`)
  };
}

function parsePointer(value: unknown, where: string): FilmPointer {
  const record = asRecord(value, `"${where}"`);
  return {
    kind: asOneOf(record['kind'], `${where}.kind`, ['cursor', 'tap'] as const),
    x: asFiniteNumber(record['x'], `${where}.x`),
    y: asFiniteNumber(record['y'], `${where}.y`)
  };
}
