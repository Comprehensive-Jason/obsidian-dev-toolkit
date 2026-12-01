import { join as libJoin } from '@mnaoumov/typescript-lib/path';
import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it
} from 'vitest';

import { parseFilmManifest } from './film-manifest.ts';
import { startFilm } from './film-recorder.ts';

let filmsFolder = '';

function fakePng(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(32);
  bytes.set([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0x0D, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

async function readManifest(): Promise<ReturnType<typeof parseFilmManifest>> {
  return parseFilmManifest(await readFile(join(filmsFolder, 'demo', 'manifest.json'), 'utf-8'));
}

beforeEach(async () => {
  filmsFolder = await mkdtemp(join(tmpdir(), 'film-recorder-'));
});

afterEach(async () => {
  await rm(filmsFolder, { force: true, recursive: true });
});

describe('startFilm', () => {
  it('empties the film folder and writes an incomplete manifest with defaults', async () => {
    await startFilm({ filmsFolder, name: 'demo' });
    await writeFile(join(filmsFolder, 'demo', 'stale.png'), 'x');
    const recorder = await startFilm({ filmsFolder, name: 'demo' });
    expect(recorder.folder).toBe(libJoin(filmsFolder, 'demo'));
    expect(await readdir(join(filmsFolder, 'demo'))).toEqual(['manifest.json']);
    expect(await readManifest()).toMatchObject({ complete: false, frames: [], kind: 'desktop', scale: 1, theme: null, width: null });
  });

  it('rejects a bad name and a bad scale', async () => {
    await expect(startFilm({ filmsFolder, name: 'Bad' })).rejects.toThrow('must be lowercase letters');
    await expect(startFilm({ filmsFolder, name: 'demo', scale: 0 })).rejects.toThrow('scale must be a number above 0');
    await expect(startFilm({ filmsFolder, name: 'demo', scale: Infinity })).rejects.toThrow('scale must be a number above 0');
  });
});

describe('FilmRecorder', () => {
  it('writes frames, steps and pointers, then marks the film complete', async () => {
    const recorder = await startFilm({ filmsFolder, kind: 'phone', name: 'demo', scale: 3, theme: 'dark' });
    await recorder.shot(fakePng(30, 60), { caption: 'One', hold: 2, pointer: { kind: 'tap', x: 1, y: 2 } });
    await recorder.shot(fakePng(30, 60), { caption: 'One' });
    await recorder.shot(fakePng(30, 60));
    await recorder.shot(fakePng(30, 60), { caption: 'Two' });
    const unfinished = await readManifest();
    expect(unfinished.complete).toBe(false);
    const manifest = await recorder.finish();
    expect(manifest).toEqual(await readManifest());
    expect(manifest).toMatchObject({
      captions: ['One', 'Two'],
      complete: true,
      frames: [
        { caption: 0, file: 'frame-0001.png', hold: 2, pointer: { kind: 'tap', x: 1, y: 2 } },
        { caption: 0, file: 'frame-0002.png', hold: 1, pointer: null },
        { caption: null, file: 'frame-0003.png', hold: 1, pointer: null },
        { caption: 1, file: 'frame-0004.png', hold: 1, pointer: null }
      ],
      height: 60,
      kind: 'phone',
      scale: 3,
      theme: 'dark',
      width: 30
    });
    expect(await readFile(join(filmsFolder, 'demo', 'frame-0001.png'))).toEqual(Buffer.from(fakePng(30, 60)));
  });

  it('rejects a frame of another size, a bad hold and a frame that is not a PNG', async () => {
    const recorder = await startFilm({ filmsFolder, name: 'demo' });
    await recorder.shot(fakePng(30, 60));
    await expect(recorder.shot(fakePng(31, 60))).rejects.toThrow('frame 2 is 31 x 60 px, but the film is 30 x 60 px');
    await expect(recorder.shot(fakePng(30, 60), { hold: 0 })).rejects.toThrow('hold must be a number of seconds above 0');
    await expect(recorder.shot(fakePng(30, 60), { hold: Infinity })).rejects.toThrow('hold must be a number');
    await expect(recorder.shot(new Uint8Array(4))).rejects.toThrow('Not a PNG');
  });

  it('refuses to finish without frames, and to go on after finishing', async () => {
    const recorder = await startFilm({ filmsFolder, name: 'demo' });
    await expect(recorder.finish()).rejects.toThrow('has no frames');
    await recorder.shot(fakePng(2, 2));
    await recorder.finish();
    await expect(recorder.shot(fakePng(2, 2))).rejects.toThrow('is already finished');
    await expect(recorder.finish()).rejects.toThrow('is already finished');
  });
});
