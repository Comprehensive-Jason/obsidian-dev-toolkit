import {
  describe,
  expect,
  it
} from 'vitest';

import type { FilmManifest } from './film-manifest.ts';

import {
  assertFilmName,
  FILM_MANIFEST_VERSION,
  parseFilmManifest,
  serializeFilmManifest
} from './film-manifest.ts';

const MANIFEST: FilmManifest = {
  captions: ['Open it', 'Close it'],
  complete: true,
  frames: [
    { caption: 0, file: 'frame-0001.png', hold: 1, pointer: { kind: 'cursor', x: 10, y: 20 } },
    { caption: null, file: 'frame-0002.png', hold: 0.5, pointer: null }
  ],
  height: 400,
  kind: 'phone',
  name: 'my-film',
  scale: 2,
  theme: 'dark',
  version: FILM_MANIFEST_VERSION,
  width: 600
};

function withChange(change: Record<string, unknown>): string {
  return JSON.stringify({ ...MANIFEST, ...change });
}

function withFrame(change: Record<string, unknown>): string {
  return withChange({ frames: [{ ...MANIFEST.frames[0], ...change }] });
}

describe('assertFilmName', () => {
  it('accepts lowercase letters, digits and dashes', () => {
    expect(assertFilmName('a-1')).toBe('a-1');
  });

  it.each(['', '-a', 'A', 'a b', 'a/b'])('rejects %j', (name) => {
    expect(() => assertFilmName(name)).toThrow('must be lowercase letters');
  });
});

describe('parseFilmManifest', () => {
  it('round-trips a manifest', () => {
    expect(parseFilmManifest(serializeFilmManifest(MANIFEST))).toEqual(MANIFEST);
  });

  it('reads a null theme, null size and a tap pointer', () => {
    const text = withChange({
      frames: [{ caption: null, file: 'frame-0001.png', hold: 1, pointer: { kind: 'tap', x: 1, y: 2 } }],
      height: null,
      theme: null,
      width: null
    });
    expect(parseFilmManifest(text)).toMatchObject({ height: null, theme: null, width: null });
  });

  it.each([
    ['not JSON', '{', 'is not JSON'],
    ['an array', '[]', 'must be an object'],
    ['null', 'null', 'must be an object'],
    ['another version', withChange({ version: 2 }), 'has version 2'],
    ['captions not an array', withChange({ captions: 'x' }), '"captions" must be an array'],
    ['a caption not a string', withChange({ captions: [1] }), '"captions[0]" must be a string'],
    ['complete not a boolean', withChange({ complete: 'yes' }), '"complete" must be true or false'],
    ['a height of zero', withChange({ height: 0 }), '"height" must be a positive whole number'],
    ['a fractional width', withChange({ width: 1.5 }), '"width" must be a positive whole number'],
    ['a width that is text', withChange({ width: '1' }), '"width" must be a positive whole number'],
    ['an unknown kind', withChange({ kind: 'tablet' }), '"kind" must be one of'],
    ['a kind that is not text', withChange({ kind: 1 }), '"kind" must be one of'],
    ['a bad name', withChange({ name: 'My Film' }), 'must be lowercase letters'],
    ['a scale of zero', withChange({ scale: 0 }), '"scale" must be above 0'],
    ['a scale that is not a number', withChange({ scale: NaN }), '"scale" must be a number'],
    ['an unknown theme', withChange({ theme: 'blue' }), '"theme" must be one of'],
    ['a frame that is not an object', withChange({ frames: [1] }), '"frames[0]" must be an object'],
    ['a caption index out of range', withFrame({ caption: 2 }), '"frames[0].caption" must be null or the index'],
    ['a negative caption index', withFrame({ caption: -1 }), '"frames[0].caption" must be null or the index'],
    ['a caption that is text', withFrame({ caption: 'a' }), '"frames[0].caption" must be null or the index'],
    ['a frame in a subfolder', withFrame({ file: 'a/b.png' }), 'must be a PNG file name'],
    ['a frame with a backslash', withFrame({ file: String.raw`a\b.png` }), 'must be a PNG file name'],
    ['a frame that is not a PNG', withFrame({ file: 'a.jpg' }), 'must be a PNG file name'],
    ['a hold of zero', withFrame({ hold: 0 }), '"frames[0].hold" must be above 0'],
    ['an unknown pointer kind', withFrame({ pointer: { kind: 'pen', x: 1, y: 1 } }), '"frames[0].pointer.kind" must be one of'],
    ['a pointer without x', withFrame({ pointer: { kind: 'tap', y: 1 } }), '"frames[0].pointer.x" must be a number']
  ])('rejects %s', (_name, text, message) => {
    expect(() => parseFilmManifest(text)).toThrow(message);
  });
});
