import {
  describe,
  expect,
  it
} from 'vitest';

import type { FilmManifest } from './film-manifest.ts';

import {
  budgetVerdict,
  compareFrames,
  densityWarnings,
  describeLoopDifference,
  formatByteCount,
  shortHoldWarning
} from './film-checks.ts';

const BUDGET = { failByteCount: 200, warnByteCount: 100 };

function manifest(change: Partial<FilmManifest>): FilmManifest {
  return {
    captions: [],
    complete: true,
    frames: [],
    height: 400,
    kind: 'desktop',
    name: 'film',
    scale: 2,
    theme: null,
    version: 1,
    width: 600,
    ...change
  };
}

describe('budgetVerdict', () => {
  it.each([
    [100, 'ok'],
    [101, 'warn'],
    [200, 'warn'],
    [201, 'fail']
  ])('rates %d bytes %s', (byteCount, verdict) => {
    expect(budgetVerdict(byteCount, BUDGET)).toBe(verdict);
  });
});

describe('formatByteCount', () => {
  it.each([
    [0, '1 KB'],
    [340 * 1024, '340 KB'],
    [1.4 * 1024 * 1024, '1.4 MB']
  ])('formats %d', (byteCount, text) => {
    expect(formatByteCount(byteCount)).toBe(text);
  });
});

describe('densityWarnings', () => {
  it('is empty for a sharp film', () => {
    expect(densityWarnings(manifest({}))).toEqual([]);
  });

  it('warns about a soft film and a size that does not divide by the scale', () => {
    const warnings = densityWarnings(manifest({ height: 401, scale: 1.5 }));
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain('shot at scale 1.5');
    expect(warnings[1]).toContain('600 x 401 px');
  });

  it('skips the size check before the first frame', () => {
    expect(densityWarnings(manifest({ height: null, width: null }))).toEqual([]);
  });
});

describe('shortHoldWarning', () => {
  it('is null when every hold is at least one GIF frame', () => {
    expect(shortHoldWarning([{ file: 'a.png', hold: 0.1 }], 10)).toBeNull();
  });

  it('names one short frame', () => {
    expect(shortHoldWarning([{ file: 'a.png', hold: 0.05 }], 10)).toBe(
      'frame a.png (0.05 s) is held for less than one GIF frame (0.10 s at 10 fps), so the GIF can skip it. Hold it longer, or raise --gif-fps.'
    );
  });

  it('names five short frames and counts the rest', () => {
    const frames = Array.from({ length: 7 }, (_, index) => ({ file: `${String(index)}.png`, hold: 0.01 }));
    const warning = shortHoldWarning(frames, 10);
    expect(warning).toContain('frames 0.png (0.01 s), 1.png');
    expect(warning).toContain('and 2 more are held');
    expect(warning).toContain('skip them. Hold them longer');
  });
});

describe('compareFrames', () => {
  const black = new Uint8Array(2 * 2 * 4);

  it('is null for equal pictures, or ones within the tolerance', () => {
    const near = black.slice();
    near[0] = 8;
    expect(compareFrames({ first: black, height: 2, second: near, width: 2 })).toBeNull();
  });

  it('boxes the pixels that differ', () => {
    const changed = black.slice();
    changed[(1 * 2 + 1) * 4 + 3] = 255;
    expect(compareFrames({ first: black, height: 2, second: changed, width: 2 })).toEqual({ height: 1, ratio: 0.25, width: 1, x: 1, y: 1 });
  });

  it('takes a custom tolerance', () => {
    const near = black.slice();
    near[0] = 8;
    expect(compareFrames({ first: black, height: 2, second: near, tolerance: 0, width: 2 })).toMatchObject({ x: 0, y: 0 });
  });

  it('rejects buffers of the wrong size', () => {
    expect(() => compareFrames({ first: black, height: 3, second: black, width: 2 })).toThrow('expected 24 bytes');
  });
});

describe('describeLoopDifference', () => {
  it('gives the share in percent', () => {
    expect(describeLoopDifference({ height: 2, ratio: 0.25, width: 3, x: 4, y: 5 })).toContain('a 3 x 2 px area at (4, 5), 25.0% of the pixels');
  });

  it('says under 0.1 for a tiny share', () => {
    expect(describeLoopDifference({ height: 1, ratio: 0.0001, width: 1, x: 0, y: 0 })).toContain('under 0.1% of the pixels');
  });
});
