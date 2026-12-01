import { join as libJoin } from '@mnaoumov/typescript-lib/path';
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { FfmpegTool } from './ffmpeg.ts';
import type {
  FilmFrame,
  FilmManifest
} from './film-manifest.ts';

import {
  encodeDemoFilms,
  listFilms,
  MAX_AUTO_GIF_WIDTH,
  resolveGifWidth
} from './encode-demo-films.ts';
import { serializeFilmManifest } from './film-manifest.ts';

const mocks = vi.hoisted(() => ({
  createFfmpegTool: vi.fn(),
  loadResvgRenderer: vi.fn(),
  locateFfmpeg: vi.fn(),
  rename: vi.fn()
}));

vi.mock('./ffmpeg.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./ffmpeg.ts')>()),
  createFfmpegTool: mocks.createFfmpegTool,
  locateFfmpeg: mocks.locateFfmpeg
}));

vi.mock('./film-compose.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./film-compose.ts')>()),
  loadResvgRenderer: mocks.loadResvgRenderer
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs/promises')>();
  mocks.rename.mockImplementation(original.rename);
  return { ...original, rename: mocks.rename };
});

const FRAME_WIDTH = 4;

let root = '';
let filmsFolder = '';
let outputFolder = '';

interface FakeFfmpeg extends FfmpegTool {
  readonly runs: string[][];
}

interface FakeFfmpegOptions {
  readonly byteCount?: number;
  readonly encoders?: string;
  readonly rawFrames?: Uint8Array[];
}

interface WriteFilmOptions extends Partial<FilmManifest> {
  readonly frameHeight?: number;
}

function fakeFfmpeg(options: FakeFfmpegOptions = {}): FakeFfmpeg {
  const runs: string[][] = [];
  const rawFrames = [...(options.rawFrames ?? [])];
  return {
    capture: () => Promise.resolve(rawFrames.shift() ?? new Uint8Array(4 * 4 * 2)),
    command: 'fake-ffmpeg',
    encoders: () => Promise.resolve(options.encoders ?? ' V..... libx264'),
    run: async ($arguments): Promise<void> => {
      runs.push([...$arguments]);
      await writeFile($arguments.at(-1) ?? '', new Uint8Array(options.byteCount ?? 10));
    },
    runs
  };
}

function fakePng(height: number): Uint8Array {
  const bytes = new Uint8Array(32);
  bytes.set([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0x0D, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, FRAME_WIDTH);
  view.setUint32(20, height);
  return bytes;
}

async function writeFilm(name: string, options: WriteFilmOptions = {}): Promise<void> {
  const { frameHeight = 2, ...change } = options;
  const frames: readonly FilmFrame[] = change.frames ?? [
    { caption: null, file: 'frame-0001.png', hold: 1, pointer: null },
    { caption: null, file: 'frame-0002.png', hold: 1, pointer: null }
  ];
  const folder = join(filmsFolder, name);
  await mkdir(folder, { recursive: true });
  for (const frame of frames) {
    await writeFile(join(folder, frame.file), fakePng(frameHeight));
  }
  const manifest: FilmManifest = {
    captions: [],
    complete: true,
    frames,
    height: 2,
    kind: 'desktop',
    name,
    scale: 2,
    theme: null,
    version: 1,
    width: 4,
    ...change
  };
  await writeFile(join(folder, 'manifest.json'), serializeFilmManifest(manifest));
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'encode-demo-films-'));
  filmsFolder = join(root, 'films');
  outputFolder = join(root, 'out');
  await mkdir(filmsFolder);
  mocks.createFfmpegTool.mockReset();
  mocks.loadResvgRenderer.mockReset();
  mocks.locateFfmpeg.mockReset();
});

afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

describe('resolveGifWidth', () => {
  it('picks the frame width capped, or the width given never above the frame', () => {
    expect(resolveGifWidth(undefined, 500)).toEqual({ isClamped: false, width: 500 });
    expect(resolveGifWidth(undefined, 5000)).toEqual({ isClamped: false, width: MAX_AUTO_GIF_WIDTH });
    expect(resolveGifWidth(300, 500)).toEqual({ isClamped: false, width: 300 });
    expect(resolveGifWidth(600, 500)).toEqual({ isClamped: true, width: 500 });
  });
});

describe('listFilms', () => {
  it('sorts films into complete, incomplete and broken', async () => {
    await writeFilm('b-good');
    await writeFilm('a-unfinished', { complete: false });
    await writeFilm('c-empty', { frames: [] });
    await writeFilm('d-renamed', { name: 'other' });
    await mkdir(join(filmsFolder, 'e-no-manifest'));
    await writeFile(join(filmsFolder, 'loose.txt'), 'x');
    await mkdir(join(filmsFolder, 'f-bad-json'));
    await writeFile(join(filmsFolder, 'f-bad-json', 'manifest.json'), '{');
    const listing = await listFilms(filmsFolder);
    expect(listing.complete.map((film) => film.name)).toEqual(['b-good']);
    expect(listing.incomplete).toEqual([
      { name: 'a-unfinished', reason: expect.stringContaining('did not finish') as string },
      { name: 'c-empty', reason: 'it has no frames.' }
    ]);
    expect(listing.broken.map((film) => film.name)).toEqual(['d-renamed', 'e-no-manifest', 'f-bad-json']);
    expect(listing.broken[0]?.reason).toContain('names the film "other"');
  });

  it('explains a missing folder', async () => {
    await expect(listFilms(join(root, 'nope'))).rejects.toThrow('Cannot read the films folder');
  });
});

describe('encodeDemoFilms', () => {
  it('encodes a film into an MP4, a GIF and a poster', async () => {
    await writeFilm('demo');
    const ffmpeg = fakeFfmpeg();
    const result = await encodeDemoFilms({ ffmpeg, filmsFolder, outputFolder });
    expect(result.ffmpegCommand).toBe('fake-ffmpeg');
    expect(result.films).toEqual([
      {
        errors: [],
        name: 'demo',
        outputs: ['demo.mp4', 'demo.gif', 'demo.png'].map((fileName) => ({
          byteCount: 10,
          path: libJoin(outputFolder, fileName),
          verdict: 'ok'
        })),
        warnings: []
      }
    ]);
    expect(ffmpeg.runs[0]).toContain('libx264');
    expect(ffmpeg.runs[1]?.join(' ')).toContain('fps=10,scale=4:-1');
    expect(ffmpeg.runs[2]).toContain('scale=4:-1:flags=lanczos');
    expect(await readFile(join(outputFolder, 'demo.gif'))).toHaveLength(10);
  });

  it('draws frames that need it with the renderer given, with the layout and caption options', async () => {
    await writeFilm('demo', {
      captions: ['Step'],
      frames: [
        { caption: 0, file: 'frame-0001.png', hold: 1, pointer: null },
        { caption: null, file: 'frame-0002.png', hold: 1, pointer: { kind: 'tap', x: 1, y: 1 } }
      ]
    });
    const svgs: string[] = [];
    function renderSvg(svg: string): Promise<Uint8Array> {
      svgs.push(svg);
      return Promise.resolve(fakePng(2));
    }
    const result = await encodeDemoFilms({
      ffmpeg: fakeFfmpeg(),
      filmsFolder,
      layout: { accent: '#010203' },
      outputFolder,
      renderSvg,
      shouldDrawDesktopCaptions: false
    });
    expect(result.films[0]?.errors).toEqual([]);
    expect(svgs).toHaveLength(1);
    expect(svgs[0]).toContain('#010203');
  });

  it('loads the default renderer once, only when a frame needs drawing', async () => {
    await writeFilm('demo', {
      frames: [
        { caption: null, file: 'frame-0001.png', hold: 1, pointer: { kind: 'cursor', x: 1, y: 1 } },
        { caption: null, file: 'frame-0002.png', hold: 1, pointer: { kind: 'cursor', x: 1, y: 1 } }
      ]
    });
    const render = vi.fn(() => Promise.resolve(fakePng(2)));
    mocks.loadResvgRenderer.mockResolvedValue(render);
    await encodeDemoFilms({ ffmpeg: fakeFfmpeg(), filmsFolder, outputFolder });
    expect(mocks.loadResvgRenderer).toHaveBeenCalledOnce();
    expect(render).toHaveBeenCalledTimes(2);
  });

  it('finds ffmpeg itself when none is given', async () => {
    await writeFilm('demo');
    mocks.locateFfmpeg.mockResolvedValue({ command: 'found', version: 'v' });
    mocks.createFfmpegTool.mockReturnValue(fakeFfmpeg());
    await encodeDemoFilms({ env: { A: 'b' }, filmsFolder, outputFolder });
    expect(mocks.locateFfmpeg).toHaveBeenCalledWith({ A: 'b' });
    expect(mocks.createFfmpegTool).toHaveBeenCalledWith('found');
    await encodeDemoFilms({ filmsFolder, outputFolder });
    expect(mocks.locateFfmpeg).toHaveBeenLastCalledWith(process.env);
  });

  it('writes only what is asked, with the GIF and poster options given', async () => {
    await writeFilm('demo');
    const ffmpeg = fakeFfmpeg({ encoders: '' });
    const result = await encodeDemoFilms({
      ffmpeg,
      filmsFolder,
      gifColorCount: 16,
      gifFps: 5,
      gifWidth: 8,
      loop: 'off',
      outputFolder,
      posterWidth: 2,
      shouldWriteMp4: false
    });
    expect(result.films[0]?.outputs.map((output) => output.path.split('/').at(-1))).toEqual(['demo.gif', 'demo.png']);
    expect(result.films[0]?.warnings).toEqual(['the GIF width 8 is above the frame width, so 4 px is used.']);
    expect(ffmpeg.runs[0]?.join(' ')).toContain('fps=5,scale=4:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=16');
    expect(ffmpeg.runs[1]).toContain('scale=2:-1:flags=lanczos');
    const mp4Ffmpeg = fakeFfmpeg();
    await encodeDemoFilms({ ffmpeg: mp4Ffmpeg, filmsFolder, mp4Fps: 24, outputFolder, shouldWriteGif: false, shouldWritePoster: false });
    expect(mp4Ffmpeg.runs.at(-1)?.join(' ')).toContain('fps=24');
  });

  it('warns about short holds, low density and sizes over the warning size, and fails sizes over the limit', async () => {
    await writeFilm('demo', {
      frames: [{ caption: null, file: 'frame-0001.png', hold: 0.01, pointer: null }],
      scale: 1
    });
    const result = await encodeDemoFilms({
      budget: { failByteCount: 15, warnByteCount: 5 },
      ffmpeg: fakeFfmpeg(),
      filmsFolder,
      outputFolder
    });
    const film = result.films[0];
    expect(film?.outputs.map((output) => output.verdict)).toEqual(['warn', 'warn', 'warn']);
    expect(film?.warnings.join('\n')).toContain('shot at scale 1');
    expect(film?.warnings.join('\n')).toContain('held for less than one GIF frame');
    expect(film?.warnings.join('\n')).toContain('demo.mp4 is 1 KB, above the 1 KB warning size.');
    const failed = await encodeDemoFilms({
      budget: { failByteCount: 5, warnByteCount: 1 },
      ffmpeg: fakeFfmpeg(),
      filmsFolder,
      outputFolder
    });
    expect(failed.films[0]?.errors).toHaveLength(3);
    expect(failed.films[0]?.errors[0]).toContain('above the 1 KB limit');
  });

  it('warns or fails on a loop that does not close', async () => {
    await writeFilm('demo');
    const black = new Uint8Array(4 * 2 * 4);
    const white = new Uint8Array(4 * 2 * 4).fill(255);
    const warned = await encodeDemoFilms({ ffmpeg: fakeFfmpeg({ rawFrames: [black, white] }), filmsFolder, outputFolder });
    expect(warned.films[0]?.warnings[0]).toContain('loop does not close');
    const failed = await encodeDemoFilms({ ffmpeg: fakeFfmpeg({ rawFrames: [black, white] }), filmsFolder, loop: 'fail', outputFolder });
    expect(failed.films[0]?.errors[0]).toContain('loop does not close');
  });

  it('reports a missing frame, a frame of the wrong size and a failed encode as film errors', async () => {
    await writeFilm('a-missing');
    await rm(join(filmsFolder, 'a-missing', 'frame-0002.png'));
    await writeFilm('b-resized', { frameHeight: 3 });
    await writeFilm('c-failing');
    const ffmpeg = fakeFfmpeg();
    const failing: FfmpegTool = {
      ...ffmpeg,
      run: async ($arguments): Promise<void> => {
        if ($arguments.at(-1)?.includes('c-failing') === true) {
          // eslint-disable-next-line @typescript-eslint/only-throw-error -- The case is a throw that is not an Error.
          throw 'plain failure';
        }
        await ffmpeg.run($arguments);
      }
    };
    const result = await encodeDemoFilms({ ffmpeg: failing, filmsFolder, outputFolder });
    expect(result.films.map((film) => film.errors)).toEqual([
      ['frame frame-0002.png is missing. Record the film again.'],
      [expect.stringContaining('frame frame-0001.png is 4 x 3 px, but the manifest says 4 x 2')],
      ['plain failure']
    ]);
  });

  it('selects films by name and refuses unknown names', async () => {
    await writeFilm('one');
    await writeFilm('two');
    await writeFilm('three', { complete: false });
    await mkdir(join(filmsFolder, 'four'));
    const result = await encodeDemoFilms({ ffmpeg: fakeFfmpeg(), filmNames: ['two', 'three', 'four'], filmsFolder, outputFolder });
    expect(result.films.map((film) => film.name)).toEqual(['two']);
    expect(result.incomplete.map((film) => film.name)).toEqual(['three']);
    expect(result.broken.map((film) => film.name)).toEqual(['four']);
    await expect(encodeDemoFilms({ ffmpeg: fakeFfmpeg(), filmNames: ['nope', 'two'], filmsFolder, outputFolder })).rejects.toThrow(
      'No film named "nope" in'
    );
  });

  it('returns without ffmpeg when no film is complete', async () => {
    await writeFilm('demo', { complete: false });
    const result = await encodeDemoFilms({ filmsFolder, outputFolder });
    expect(result).toMatchObject({ ffmpegCommand: null, films: [] });
    expect(mocks.locateFfmpeg).not.toHaveBeenCalled();
  });

  it('refuses when every output is off, and when ffmpeg has no libx264 for the MP4', async () => {
    await writeFilm('demo');
    await expect(encodeDemoFilms({ filmsFolder, outputFolder, shouldWriteGif: false, shouldWriteMp4: false, shouldWritePoster: false }))
      .rejects.toThrow('Nothing to write');
    await expect(encodeDemoFilms({ ffmpeg: fakeFfmpeg({ encoders: 'libx265' }), filmsFolder, outputFolder })).rejects.toThrow(
      'fake-ffmpeg has no libx264 encoder'
    );
  });

  it('copies across volumes when a rename cannot, and rethrows any other rename failure', async () => {
    await writeFilm('demo', { frames: [{ caption: null, file: 'frame-0001.png', hold: 1, pointer: null }] });
    const crossDevice = Object.assign(new Error('cross-device link'), { code: 'EXDEV' });
    mocks.rename.mockRejectedValueOnce(crossDevice);
    const moved = await encodeDemoFilms({ ffmpeg: fakeFfmpeg(), filmsFolder, outputFolder, shouldWriteGif: false, shouldWritePoster: false });
    expect(moved.films[0]?.errors).toEqual([]);
    expect(await readFile(join(outputFolder, 'demo.mp4'))).toHaveLength(10);
    mocks.rename.mockRejectedValueOnce(new Error('disk full'));
    const failed = await encodeDemoFilms({ ffmpeg: fakeFfmpeg(), filmsFolder, outputFolder, shouldWriteGif: false, shouldWritePoster: false });
    expect(failed.films[0]?.errors).toEqual(['disk full']);
  });
});
