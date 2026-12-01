import process from 'node:process';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { EncodeDemoFilmsResult } from './encode-demo-films.ts';

import {
  DEFAULT_FILMS_FOLDER,
  DEFAULT_FILMS_OUTPUT_FOLDER,
  formatEncodeDemoFilmsResult,
  parseEncodeDemoFilmsArguments,
  runEncodeDemoFilmsCli
} from './encode-demo-films-cli.ts';

const mocks = vi.hoisted(() => ({
  encodeDemoFilms: vi.fn()
}));

vi.mock('./encode-demo-films.ts', () => ({
  encodeDemoFilms: mocks.encodeDemoFilms
}));

const GOOD_RESULT: EncodeDemoFilmsResult = {
  broken: [],
  ffmpegCommand: 'ffmpeg',
  films: [{ errors: [], name: 'demo', outputs: [{ byteCount: 2048, path: 'out/demo.gif', verdict: 'ok' }], warnings: ['soft'] }],
  incomplete: [{ name: 'wip', reason: 'unfinished' }]
};

let stdout: string[] = [];
let stderr: string[] = [];

beforeEach(() => {
  stdout = [];
  stderr = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((text) => {
    stdout.push(String(text));
    return true;
  });
  vi.spyOn(process.stderr, 'write').mockImplementation((text) => {
    stderr.push(String(text));
    return true;
  });
  mocks.encodeDemoFilms.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('parseEncodeDemoFilmsArguments', () => {
  it('uses the default folders', () => {
    expect(parseEncodeDemoFilmsArguments([])).toEqual({ filmsFolder: DEFAULT_FILMS_FOLDER, outputFolder: DEFAULT_FILMS_OUTPUT_FOLDER });
  });

  it('reads every option', () => {
    expect(
      parseEncodeDemoFilmsArguments([
        'one',
        'two',
        '--films=f',
        '--out=o',
        '--warn-kb=100',
        '--fail-kb=200',
        '--gif-colors=64',
        '--gif-fps=12',
        '--gif-width=800',
        '--loop=fail',
        '--mp4-fps=25',
        '--poster-width=600',
        String.raw`--title=My\nPlugin`,
        '--no-captions',
        '--no-gif',
        '--no-mp4',
        '--no-poster'
      ])
    ).toEqual({
      budget: { failByteCount: 204_800, warnByteCount: 102_400 },
      filmNames: ['one', 'two'],
      filmsFolder: 'f',
      gifColorCount: 64,
      gifFps: 12,
      gifWidth: 800,
      layout: { title: 'My\nPlugin' },
      loop: 'fail',
      mp4Fps: 25,
      outputFolder: 'o',
      posterWidth: 600,
      shouldDrawDesktopCaptions: false,
      shouldWriteGif: false,
      shouldWriteMp4: false,
      shouldWritePoster: false
    });
  });

  it.each([
    [['--loop=sometimes'], '--loop must be one of fail, off, warn'],
    [['--warn-kb=1'], '--warn-kb and --fail-kb go together'],
    [['--fail-kb=1'], '--warn-kb and --fail-kb go together'],
    [['--warn-kb=2', '--fail-kb=1'], '--warn-kb (2) must not be above --fail-kb (1)'],
    [['--gif-colors=1'], '--gif-colors must be a whole number from 2 to 256, got "1"'],
    [['--gif-fps=1.5'], '--gif-fps must be a whole number'],
    [['--gif-fps=61'], '--gif-fps must be a whole number'],
    [['--unknown'], 'Unknown option']
  ])('rejects %j', ($arguments, message) => {
    expect(() => parseEncodeDemoFilmsArguments($arguments)).toThrow(message);
  });
});

describe('formatEncodeDemoFilmsResult', () => {
  it('lists outputs, warnings and skips, and passes', () => {
    expect(formatEncodeDemoFilmsResult(GOOD_RESULT)).toEqual({
      exitCode: 0,
      stderr: ['demo: warning: soft', 'wip: skipped: unfinished'],
      stdout: ['ffmpeg: ffmpeg', 'demo: wrote out/demo.gif (2 KB)', 'Encoded 1 of 1 film(s).']
    });
  });

  it('fails on a film error or a broken film', () => {
    const formatted = formatEncodeDemoFilmsResult({
      broken: [{ name: 'bad', reason: 'no manifest' }],
      ffmpegCommand: 'ffmpeg',
      films: [{ errors: ['too big'], name: 'demo', outputs: [], warnings: [] }],
      incomplete: []
    });
    expect(formatted.exitCode).toBe(1);
    expect(formatted.stderr).toEqual(['demo: error: too big', 'bad: error: no manifest']);
    expect(formatted.stdout).toEqual(['ffmpeg: ffmpeg', 'Encoded 0 of 2 film(s).']);
  });

  it('fails when there is nothing to encode', () => {
    const formatted = formatEncodeDemoFilmsResult({ broken: [], ffmpegCommand: null, films: [], incomplete: [] });
    expect(formatted.exitCode).toBe(1);
    expect(formatted.stderr[0]).toContain('No complete film to encode');
    expect(formatted.stdout).toEqual(['Encoded 0 of 0 film(s).']);
  });
});

describe('runEncodeDemoFilmsCli', () => {
  it('prints the result and returns its exit code', async () => {
    mocks.encodeDemoFilms.mockResolvedValue(GOOD_RESULT);
    await expect(runEncodeDemoFilmsCli(['--films=f'])).resolves.toBe(0);
    expect(mocks.encodeDemoFilms).toHaveBeenCalledWith({ filmsFolder: 'f', outputFolder: DEFAULT_FILMS_OUTPUT_FOLDER });
    expect(stdout.join('')).toContain('demo: wrote out/demo.gif (2 KB)\n');
    expect(stderr.join('')).toContain('demo: warning: soft\n');
  });

  it('prints a failure and returns 1', async () => {
    mocks.encodeDemoFilms.mockRejectedValue(new Error('no ffmpeg'));
    await expect(runEncodeDemoFilmsCli([])).resolves.toBe(1);
    expect(stderr).toEqual(['no ffmpeg\n']);
    mocks.encodeDemoFilms.mockRejectedValue('plain');
    await expect(runEncodeDemoFilmsCli([])).resolves.toBe(1);
    expect(stderr.at(-1)).toBe('plain\n');
  });
});
