/**
 * @file
 *
 * Draws what a film's frames lack before they are encoded: the cursor or tap a frame records, the caption bar of a
 * desktop film, and the layout of a phone film, with the screen beside its numbered step list and the current step
 * lit.
 *
 * Each composed frame is an SVG that embeds the captured PNG, rendered by `@resvg/resvg-js`, an optional peer loaded
 * only when a film needs it. The same drawing therefore works for desktop and Android captures, with no browser.
 *
 * Re-implemented after `obsidian-plugin-dev-kit`'s `src/demo/phone-layout.ts`, `src/demo/phone-render.ts` and the
 * overlay half of `src/e2e/demo/page-scripts.ts` (v0.4.0, aa82d95, MIT, Copyright (c) Dimagious), which draw the same
 * things as HTML in the page and in an Electron window.
 */

import type {
  FilmFrame,
  FilmManifest,
  FilmPointer,
  FilmTheme
} from './film-manifest.ts';

/**
 * The CSS size of a composed phone page; it is rendered at {@link PHONE_PAGE_SCALE}.
 */
export const PHONE_PAGE_WIDTH = 1000;

/**
 * The CSS height of a composed phone page.
 */
export const PHONE_PAGE_HEIGHT = 620;

/**
 * The scale a phone page is rendered at, so each frame is 2000 x 1240 px.
 */
export const PHONE_PAGE_SCALE = 2;

/**
 * The font stack the captions are drawn with, close to Obsidian's interface font.
 */
export const DEFAULT_FILM_FONT = 'Segoe UI, Inter, Roboto, Helvetica Neue, Arial, sans-serif';

const PHONE_MAX_WIDTH = 420;
const PHONE_MAX_HEIGHT = 540;
const PHONE_PADDING = 64;
const PHONE_GAP = 56;
const PHONE_RADIUS = 36;
const TITLE_SIZE = 26;
const TITLE_GAP = 22;
const STEP_SIZE = 20;
const STEP_HEADING_SIZE = 22;
const STEP_TEXT_SIZE = 17;
const STEP_PADDING = 10;
const STEP_LINE_HEIGHT = 1.3;
const STEP_NUMBER_RADIUS = 15;
const STEP_NUMBER_SIZE = 15;
const STEP_NUMBER_GAP = 14;
const CAPTION_BAR_HEIGHT = 48;
const CAPTION_SIZE = 20;
const TAP_RADIUS = 18;
const TAP_DOT_RADIUS = 5;
const CURSOR_POINTS = '0,0 0,17 4.5,13 7.5,20 10,19 7,12 13,12';
const HALF = 2;
const SHADOW_OFFSET = 4;
const TAP_STROKE_WIDTH = 2;
const ROUNDING_FACTOR = 100;

/**
 * Parameters of {@link buildDesktopFrameSvg}.
 */
export interface BuildDesktopFrameSvgParams {
  /**
   * The caption drawn in a bar at the bottom, or `null` for none.
   */
  readonly caption: null | string;

  /**
   * The frame's height in pixels.
   */
  readonly height: number;

  /**
   * The frame's PNG as a `data:` URL.
   */
  readonly imageDataUrl: string;

  /**
   * The layout.
   */
  readonly layout: FilmLayout;

  /**
   * The pointer, or `null` for none.
   */
  readonly pointer: FilmPointer | null;

  /**
   * The device pixel ratio of the frame.
   */
  readonly scale: number;

  /**
   * The frame's width in pixels.
   */
  readonly width: number;
}

/**
 * Parameters of {@link buildFilmFrameSvgs}.
 */
export interface BuildFilmFrameSvgsParams {
  /**
   * The layout. Defaults to {@link resolveFilmLayout} of the film's theme.
   */
  readonly layout?: FilmLayout;

  /**
   * The film.
   */
  readonly manifest: FilmManifest;

  /**
   * Reads a frame's PNG.
   */
  readonly readFrame: (frame: FilmFrame) => Promise<Uint8Array>;

  /**
   * Whether a desktop film draws its captions in a bar. Defaults to `true`.
   */
  readonly shouldDrawDesktopCaptions?: boolean;
}

/**
 * Parameters of {@link buildPhoneFrameSvg}.
 */
export interface BuildPhoneFrameSvgParams {
  /**
   * Every step of the film.
   */
  readonly captions: readonly string[];

  /**
   * The screen's height in pixels.
   */
  readonly height: number;

  /**
   * The screen's PNG as a `data:` URL.
   */
  readonly imageDataUrl: string;

  /**
   * The layout.
   */
  readonly layout: FilmLayout;

  /**
   * The pointer, or `null` for none.
   */
  readonly pointer: FilmPointer | null;

  /**
   * The device pixel ratio of the screen.
   */
  readonly scale: number;

  /**
   * The index of the lit step, or `null` for none.
   */
  readonly step: null | number;

  /**
   * The screen's width in pixels.
   */
  readonly width: number;
}

/**
 * The colors of the composed frames.
 */
export interface FilmColors {
  /**
   * The color of the lit step and of a tap.
   */
  readonly accent: string;

  /**
   * The page background of a phone film.
   */
  readonly background: string;

  /**
   * The color of the steps that are not lit.
   */
  readonly muted: string;

  /**
   * The color of the text.
   */
  readonly text: string;
}

/**
 * The colors, font and title of the composed frames.
 */
export interface FilmLayout extends FilmColors {
  /**
   * The font family.
   */
  readonly font: string;

  /**
   * The heading above a phone film's steps, or `null` for none.
   */
  readonly title: null | string;
}

/**
 * A caption split at its line breaks.
 */
export interface SplitCaption {
  /**
   * The first line.
   */
  readonly heading: string;

  /**
   * The non-empty lines after it.
   */
  readonly lines: readonly string[];
}

/**
 * Renders an SVG to PNG bytes.
 */
export type SvgRenderer = (svg: string) => Promise<Uint8Array>;

const DEFAULT_COLORS: Readonly<Record<FilmTheme, FilmColors>> = {
  dark: { accent: '#a48cff', background: '#191722', muted: '#8a8794', text: '#e4e4e8' },
  light: { accent: '#6f4fe0', background: '#f4f1fd', muted: '#8b8b94', text: '#222222' }
};

/**
 * Builds the SVG of a desktop frame: the capture, its pointer and its caption bar.
 *
 * @param params - The frame.
 * @returns The SVG.
 */
export function buildDesktopFrameSvg(params: BuildDesktopFrameSvgParams): string {
  const { height, layout, scale, width } = params;
  const parts = [`<image href="${params.imageDataUrl}" x="0" y="0" width="${String(width)}" height="${String(height)}"/>`];
  if (params.pointer !== null) {
    parts.push(pointerSvg(params.pointer.x * scale, params.pointer.y * scale, params.pointer.kind, scale, layout.accent));
  }
  if (params.caption !== null) {
    const barHeight = CAPTION_BAR_HEIGHT * scale;
    const { heading, lines } = splitCaption(params.caption);
    const text = [heading, ...lines].join(' · ');
    parts.push(
      `<rect x="0" y="${formatNumber(height - barHeight)}" width="${String(width)}" height="${formatNumber(barHeight)}" fill="#000000" fill-opacity="0.72"/>`,
      `<text x="${formatNumber(width / HALF)}" y="${formatNumber(height - barHeight / HALF)}" text-anchor="middle" dominant-baseline="central" font-family="${escapeXml(layout.font)}" font-size="${formatNumber(CAPTION_SIZE * scale)}" font-weight="600" fill="#ffffff">${escapeXml(text)}</text>`
    );
  }
  return svgDocument(width, height, parts);
}

/**
 * Builds the SVG of every frame that needs drawing, and leaves the others alone.
 *
 * @param params - The film and how to read its frames.
 * @returns One entry per frame: the SVG, or `null` for a frame encoded as captured.
 */
export async function buildFilmFrameSvgs(params: BuildFilmFrameSvgsParams): Promise<(null | string)[]> {
  const { manifest } = params;
  const layout = params.layout ?? resolveFilmLayout(manifest.theme);
  const shouldDrawDesktopCaptions = params.shouldDrawDesktopCaptions ?? true;
  const width = manifest.width ?? 0;
  const height = manifest.height ?? 0;
  const svgs: (null | string)[] = [];
  let step: null | number = null;
  for (const frame of manifest.frames) {
    step = frame.caption ?? step;
    const caption = shouldDrawDesktopCaptions && frame.caption !== null ? manifest.captions[frame.caption] ?? null : null;
    if (manifest.kind === 'desktop' && frame.pointer === null && caption === null) {
      svgs.push(null);
      continue;
    }
    const imageDataUrl = `data:image/png;base64,${Buffer.from(await params.readFrame(frame)).toString('base64')}`;
    const common = { height, imageDataUrl, layout, pointer: frame.pointer, scale: manifest.scale, width };
    svgs.push(
      manifest.kind === 'phone'
        ? buildPhoneFrameSvg({ ...common, captions: manifest.captions, step })
        : buildDesktopFrameSvg({ ...common, caption })
    );
  }
  return svgs;
}

/**
 * Builds the SVG of a phone frame: the screen on the left, the numbered steps on the right with the current one lit.
 * The page is {@link PHONE_PAGE_WIDTH} x {@link PHONE_PAGE_HEIGHT} CSS pixels at {@link PHONE_PAGE_SCALE}.
 *
 * @param params - The frame.
 * @returns The SVG.
 */
export function buildPhoneFrameSvg(params: BuildPhoneFrameSvgParams): string {
  const { layout, scale } = params;
  const cssWidth = params.width / scale;
  const cssHeight = params.height / scale;
  const fit = Math.min(PHONE_MAX_WIDTH / cssWidth, PHONE_MAX_HEIGHT / cssHeight, 1);
  const phoneWidth = cssWidth * fit;
  const phoneHeight = cssHeight * fit;
  const phoneX = PHONE_PADDING;
  const phoneY = (PHONE_PAGE_HEIGHT - phoneHeight) / HALF;
  const font = escapeXml(layout.font);
  const parts = [
    `<rect width="${String(PHONE_PAGE_WIDTH)}" height="${String(PHONE_PAGE_HEIGHT)}" fill="${escapeXml(layout.background)}"/>`,
    `<clipPath id="phone"><rect x="${formatNumber(phoneX)}" y="${formatNumber(phoneY)}" width="${formatNumber(phoneWidth)}" height="${formatNumber(phoneHeight)}" rx="${String(PHONE_RADIUS)}"/></clipPath>`,
    `<rect x="${formatNumber(phoneX)}" y="${formatNumber(phoneY + SHADOW_OFFSET)}" width="${formatNumber(phoneWidth)}" height="${formatNumber(phoneHeight)}" rx="${String(PHONE_RADIUS)}" fill="#000000" fill-opacity="0.12"/>`,
    `<image href="${params.imageDataUrl}" x="${formatNumber(phoneX)}" y="${formatNumber(phoneY)}" width="${formatNumber(phoneWidth)}" height="${formatNumber(phoneHeight)}" preserveAspectRatio="none" clip-path="url(#phone)"/>`,
    `<rect x="${formatNumber(phoneX)}" y="${formatNumber(phoneY)}" width="${formatNumber(phoneWidth)}" height="${formatNumber(phoneHeight)}" rx="${String(PHONE_RADIUS)}" fill="none" stroke="#7f7f7f" stroke-opacity="0.28"/>`
  ];
  if (params.pointer !== null) {
    parts.push(pointerSvg(phoneX + params.pointer.x * fit, phoneY + params.pointer.y * fit, params.pointer.kind, 1, layout.accent));
  }

  const listX = phoneX + phoneWidth + PHONE_GAP;
  const items = params.captions.map((caption) => {
    const split = splitCaption(caption);
    const textHeight = split.lines.length === 0 ? STEP_SIZE : STEP_HEADING_SIZE + STEP_TEXT_SIZE * split.lines.length;
    return { ...split, height: textHeight * STEP_LINE_HEIGHT + STEP_PADDING * HALF };
  });
  const titleLines = layout.title === null ? [] : layout.title.split('\n');
  const titleHeight = titleLines.length === 0 ? 0 : titleLines.length * TITLE_SIZE * STEP_LINE_HEIGHT + TITLE_GAP;
  let y = (PHONE_PAGE_HEIGHT - titleHeight - items.reduce((sum, item) => sum + item.height, 0)) / HALF;
  for (const line of titleLines) {
    y += TITLE_SIZE * STEP_LINE_HEIGHT;
    parts.push(
      `<text x="${formatNumber(listX)}" y="${formatNumber(y - TITLE_SIZE * (STEP_LINE_HEIGHT - 1))}" font-family="${font}" font-size="${String(TITLE_SIZE)}" font-weight="700" fill="${escapeXml(layout.text)}">${escapeXml(line)}</text>`
    );
  }
  if (titleLines.length > 0) {
    y += TITLE_GAP;
  }
  for (const [index, item] of items.entries()) {
    const isLit = index === params.step;
    const color = escapeXml(isLit ? layout.text : layout.muted);
    const centerY = y + item.height / HALF;
    const numberX = listX + STEP_NUMBER_RADIUS;
    parts.push(
      isLit
        ? `<circle cx="${formatNumber(numberX)}" cy="${formatNumber(centerY)}" r="${String(STEP_NUMBER_RADIUS)}" fill="${escapeXml(layout.accent)}"/>`
        : `<circle cx="${formatNumber(numberX)}" cy="${formatNumber(centerY)}" r="${String(STEP_NUMBER_RADIUS - 1)}" fill="none" stroke="${color}" stroke-width="2"/>`,
      `<text x="${formatNumber(numberX)}" y="${formatNumber(centerY)}" text-anchor="middle" dominant-baseline="central" font-family="${font}" font-size="${String(STEP_NUMBER_SIZE)}" font-weight="700" fill="${isLit ? '#ffffff' : color}">${String(index + 1)}</text>`
    );
    const textX = listX + STEP_NUMBER_RADIUS * HALF + STEP_NUMBER_GAP;
    const weight = isLit ? '700' : '400';
    if (item.lines.length === 0) {
      parts.push(
        `<text x="${formatNumber(textX)}" y="${formatNumber(centerY)}" dominant-baseline="central" font-family="${font}" font-size="${String(STEP_SIZE)}" font-weight="${weight}" fill="${color}">${escapeXml(item.heading)}</text>`
      );
    } else {
      let lineY = y + STEP_PADDING + STEP_HEADING_SIZE;
      parts.push(
        `<text x="${formatNumber(textX)}" y="${formatNumber(lineY)}" font-family="${font}" font-size="${String(STEP_HEADING_SIZE)}" font-weight="700" fill="${color}">${escapeXml(item.heading)}</text>`
      );
      for (const line of item.lines) {
        lineY += STEP_TEXT_SIZE * STEP_LINE_HEIGHT;
        parts.push(
          `<text x="${formatNumber(textX)}" y="${formatNumber(lineY)}" font-family="${font}" font-size="${String(STEP_TEXT_SIZE)}" font-weight="400" fill="${color}">${escapeXml(line)}</text>`
        );
      }
    }
    y += item.height;
  }
  const pixelWidth = PHONE_PAGE_WIDTH * PHONE_PAGE_SCALE;
  const pixelHeight = PHONE_PAGE_HEIGHT * PHONE_PAGE_SCALE;
  return svgDocument(pixelWidth, pixelHeight, parts, `0 0 ${String(PHONE_PAGE_WIDTH)} ${String(PHONE_PAGE_HEIGHT)}`);
}

/**
 * Tells which step each frame lights: its own, or the last one before it when it has none, such as the tap that opens
 * the next step. Frames before the first caption light nothing.
 *
 * @param frames - The frames.
 * @returns The step index of each frame, or `null`.
 */
export function captionSteps(frames: readonly FilmFrame[]): (null | number)[] {
  let current: null | number = null;
  return frames.map((frame) => {
    current = frame.caption ?? current;
    return current;
  });
}

/**
 * Escapes text for an SVG attribute or text node.
 *
 * @param text - The text.
 * @returns The escaped text.
 */
export function escapeXml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll('\'', '&#39;');
}

/**
 * Loads the default {@link SvgRenderer}, over `@resvg/resvg-js` with the system fonts.
 *
 * @returns The renderer.
 * @throws When `@resvg/resvg-js` is not installed.
 */
export async function loadResvgRenderer(): Promise<SvgRenderer> {
  let resvg: typeof import('@resvg/resvg-js');
  try {
    resvg = await import('@resvg/resvg-js');
  } catch (error) {
    throw new Error('Drawing pointers, captions or a phone layout needs @resvg/resvg-js. Run: npm install --save-dev @resvg/resvg-js', {
      cause: error
    });
  }
  return async (svg) => {
    const rendered = await resvg.renderAsync(svg, { font: { loadSystemFonts: true } });
    return new Uint8Array(rendered.asPng());
  };
}

/**
 * Picks the layout of a film: the default colors of its theme, the light ones without a theme, and the overrides.
 *
 * @param theme - The film's theme.
 * @param overrides - The colors, font and title to use instead.
 * @returns The layout.
 */
export function resolveFilmLayout(theme: FilmTheme | null, overrides: Partial<FilmLayout> = {}): FilmLayout {
  return {
    ...DEFAULT_COLORS[theme ?? 'light'],
    font: DEFAULT_FILM_FONT,
    title: null,
    ...overrides
  };
}

/**
 * Splits a caption into its heading and the lines of text below it, at line breaks.
 *
 * @param caption - The caption.
 * @returns The heading and the lines.
 */
export function splitCaption(caption: string): SplitCaption {
  const [heading = '', ...lines] = caption.split('\n').map((line) => line.trim());
  return { heading, lines: lines.filter((line) => line !== '') };
}

function formatNumber(value: number): string {
  return String(Math.round(value * ROUNDING_FACTOR) / ROUNDING_FACTOR);
}

function pointerSvg(x: number, y: number, kind: FilmPointer['kind'], scale: number, accent: string): string {
  return kind === 'tap' ? `<circle cx="${formatNumber(x)}" cy="${formatNumber(y)}" r="${formatNumber(TAP_RADIUS * scale)}" fill="${escapeXml(accent)}" fill-opacity="0.3" stroke="${escapeXml(accent)}" stroke-width="${formatNumber(TAP_STROKE_WIDTH * scale)}"/><circle cx="${formatNumber(x)}" cy="${formatNumber(y)}" r="${formatNumber(TAP_DOT_RADIUS * scale)}" fill="${escapeXml(accent)}"/>` : `<polygon points="${CURSOR_POINTS}" transform="translate(${formatNumber(x)} ${formatNumber(y)}) scale(${formatNumber(scale)})" fill="#ffffff" stroke="#000000" stroke-width="1.2" stroke-linejoin="round"/>`;
}

function svgDocument(width: number, height: number, parts: readonly string[], viewBox = `0 0 ${String(width)} ${String(height)}`): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="${String(height)}" viewBox="${viewBox}">${parts.join('')}</svg>`;
}
