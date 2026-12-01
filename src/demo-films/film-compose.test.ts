import {
  describe,
  expect,
  it
} from 'vitest';

import type { FilmManifest } from './film-manifest.ts';

import {
  buildDesktopFrameSvg,
  buildFilmFrameSvgs,
  buildPhoneFrameSvg,
  captionSteps,
  DEFAULT_FILM_FONT,
  escapeXml,
  loadResvgRenderer,
  resolveFilmLayout,
  splitCaption
} from './film-compose.ts';
import { readPngSize } from './png-size.ts';

const LAYOUT = resolveFilmLayout('light');
const IMAGE = 'data:image/png;base64,AAAA';

function manifest(change: Partial<FilmManifest>): FilmManifest {
  return {
    captions: ['First\nMore', 'Second'],
    complete: true,
    frames: [
      { caption: 0, file: 'a.png', hold: 1, pointer: null },
      { caption: null, file: 'b.png', hold: 1, pointer: { kind: 'cursor', x: 5, y: 5 } },
      { caption: null, file: 'c.png', hold: 1, pointer: null }
    ],
    height: 100,
    kind: 'desktop',
    name: 'film',
    scale: 2,
    theme: null,
    version: 1,
    width: 200,
    ...change
  };
}

describe('escapeXml', () => {
  it('escapes markup characters', () => {
    expect(escapeXml('<a href="x">&\'</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  });
});

describe('splitCaption', () => {
  it('splits a heading from the lines below it, dropping blank ones', () => {
    expect(splitCaption(' Tap \n\n See it \n')).toEqual({ heading: 'Tap', lines: ['See it'] });
    expect(splitCaption('')).toEqual({ heading: '', lines: [] });
  });
});

describe('captionSteps', () => {
  it('carries the last step forward', () => {
    const frames = [null, 0, null, 1, null].map((caption) => ({ caption, file: 'a.png', hold: 1, pointer: null }));
    expect(captionSteps(frames)).toEqual([null, 0, 0, 1, 1]);
  });
});

describe('resolveFilmLayout', () => {
  it('picks the theme colors and applies overrides', () => {
    expect(resolveFilmLayout(null)).toMatchObject({ accent: '#6f4fe0', font: DEFAULT_FILM_FONT, title: null });
    expect(resolveFilmLayout('dark', { accent: 'red', title: 'T' })).toMatchObject({ accent: 'red', background: '#191722', title: 'T' });
  });
});

describe('buildDesktopFrameSvg', () => {
  it('draws the capture alone', () => {
    const svg = buildDesktopFrameSvg({ caption: null, height: 100, imageDataUrl: IMAGE, layout: LAYOUT, pointer: null, scale: 2, width: 200 });
    expect(svg).toBe(
      `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100"><image href="${IMAGE}" x="0" y="0" width="200" height="100"/></svg>`
    );
  });

  it('draws a cursor at the scaled position and a caption bar', () => {
    const svg = buildDesktopFrameSvg({
      caption: 'Open <it>\nnow',
      height: 100,
      imageDataUrl: IMAGE,
      layout: LAYOUT,
      pointer: { kind: 'cursor', x: 10, y: 20 },
      scale: 2,
      width: 200
    });
    expect(svg).toContain('transform="translate(20 40) scale(2)"');
    expect(svg).toContain('<rect x="0" y="4" width="200" height="96"');
    expect(svg).toContain('>Open &lt;it&gt; · now</text>');
  });

  it('draws a tap', () => {
    const svg = buildDesktopFrameSvg({ caption: null, height: 100, imageDataUrl: IMAGE, layout: LAYOUT, pointer: { kind: 'tap', x: 1, y: 1 }, scale: 1, width: 200 });
    expect(svg).toContain('<circle cx="1" cy="1" r="18"');
  });
});

describe('buildPhoneFrameSvg', () => {
  it('lays the screen beside the steps, with the current one lit and a title', () => {
    const svg = buildPhoneFrameSvg({
      captions: ['Tap a day\nSee its value', 'Edit'],
      height: 2340,
      imageDataUrl: IMAGE,
      layout: resolveFilmLayout('dark', { title: 'My\nPlugin' }),
      pointer: { kind: 'tap', x: 100, y: 200 },
      scale: 3,
      step: 0,
      width: 1080
    });
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="2000" height="1240" viewBox="0 0 1000 620">/u);
    expect(svg).toContain('>My</text>');
    expect(svg).toContain('>Plugin</text>');
    expect(svg).toContain('fill="#a48cff"/><text');
    expect(svg).toContain('>Tap a day</text>');
    expect(svg).toContain('>See its value</text>');
    expect(svg).toContain('>Edit</text>');
    expect(svg).toContain('clip-path="url(#phone)"');
  });

  it('draws no lit step, no title and no pointer, and never enlarges a small screen', () => {
    const svg = buildPhoneFrameSvg({
      captions: ['One'],
      height: 100,
      imageDataUrl: IMAGE,
      layout: LAYOUT,
      pointer: null,
      scale: 1,
      step: null,
      width: 50
    });
    expect(svg).toContain('width="50" height="100" preserveAspectRatio="none"');
    expect(svg).not.toContain('fill="#6f4fe0"');
  });
});

describe('buildFilmFrameSvgs', () => {
  function readFrame(): Promise<Uint8Array> {
    return Promise.resolve(new Uint8Array([1, 2, 3]));
  }

  it('skips desktop frames with nothing to draw', async () => {
    const svgs = await buildFilmFrameSvgs({ manifest: manifest({}), readFrame });
    expect(svgs[0]).toContain('>First · More</text>');
    expect(svgs[1]).toContain('<polygon');
    expect(svgs[1]).toContain('base64,AQID');
    expect(svgs[2]).toBeNull();
  });

  it('leaves desktop captions out when asked', async () => {
    const svgs = await buildFilmFrameSvgs({ manifest: manifest({}), readFrame, shouldDrawDesktopCaptions: false });
    expect(svgs[0]).toBeNull();
  });

  it('draws every phone frame with the layout given', async () => {
    const svgs = await buildFilmFrameSvgs({
      layout: resolveFilmLayout(null, { background: '#123456' }),
      manifest: manifest({ height: null, kind: 'phone', width: null }),
      readFrame
    });
    expect(svgs.every((svg) => svg?.includes('fill="#123456"') === true)).toBe(true);
  });

  it('draws nothing for an out-of-range caption index', async () => {
    const svgs = await buildFilmFrameSvgs({ manifest: manifest({ captions: [] }), readFrame });
    expect(svgs[0]).toBeNull();
  });
});

describe('loadResvgRenderer', () => {
  it('renders an SVG to a PNG', async () => {
    const render = await loadResvgRenderer();
    const png = await render('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="3"><rect width="4" height="3" fill="red"/></svg>');
    expect(readPngSize(png)).toEqual({ height: 3, width: 4 });
  });
});
