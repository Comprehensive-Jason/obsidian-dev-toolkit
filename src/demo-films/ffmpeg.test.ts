import type { ExecException } from 'node:child_process';

import {
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import {
  buildConcatList,
  createFfmpegTool,
  FFMPEG_ENV_NAME,
  gifArguments,
  locateFfmpeg,
  mp4Arguments,
  posterArguments,
  probeFfmpeg,
  rawFrameArguments,
  stderrTail,
  totalHold
} from './ffmpeg.ts';

interface FakeRun {
  readonly error?: ExecException | null;
  readonly stderr?: string;
  readonly stdout?: string;
}

const mocks = vi.hoisted(() => ({
  execFile: vi.fn()
}));

vi.mock('node:child_process', () => ({
  execFile: mocks.execFile
}));

function execError(change: Partial<ExecException>): ExecException {
  return Object.assign(new Error('spawn failed'), change) as ExecException;
}

function fakeRun(run: FakeRun): void {
  type ExecFileCallback = (error: ExecException | null, stdout: Buffer, stderr: Buffer) => void;
  mocks.execFile.mockImplementationOnce((_command: string, _arguments: string[], _options: unknown, callback: ExecFileCallback) => {
    callback(run.error ?? null, Buffer.from(run.stdout ?? ''), Buffer.from(run.stderr ?? ''));
  });
}

const FRAMES = [
  { file: 'a.png', hold: 1 },
  { file: 'b.png', hold: 0.5 }
];

beforeEach(() => {
  mocks.execFile.mockReset();
});

describe('buildConcatList', () => {
  it('lists each frame with its duration and repeats the last one', () => {
    expect(buildConcatList('/w/it\'s', FRAMES)).toBe(
      [
        'ffconcat version 1.0',
        String.raw`file '/w/it'\''s/a.png'`,
        'option pattern_type none',
        'duration 1.000',
        String.raw`file '/w/it'\''s/b.png'`,
        'option pattern_type none',
        'duration 0.500',
        String.raw`file '/w/it'\''s/b.png'`,
        'option pattern_type none',
        ''
      ].join('\n')
    );
  });

  it('rejects a film with no frames', () => {
    expect(() => buildConcatList('/w', [])).toThrow('no frames');
  });
});

describe('argument builders', () => {
  it('sums the holds', () => {
    expect(totalHold(FRAMES)).toBe(1.5);
  });

  it('builds the MP4 encode', () => {
    const $arguments = mp4Arguments({ fps: 30, frames: FRAMES, listPath: 'list', outputPath: 'out.mp4' });
    expect($arguments).toEqual(expect.arrayContaining(['-f', 'concat', '-i', 'list', '-t', '1.500', 'libx264', 'out.mp4']));
    expect($arguments).toContain('fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p');
  });

  it('builds the GIF encode', () => {
    const $arguments = gifArguments({ colors: 64, fps: 10, frames: FRAMES, listPath: 'list', outputPath: 'out.gif', width: 500 });
    expect($arguments.join(' ')).toContain('fps=10,scale=500:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=64');
    expect($arguments.at(-1)).toBe('out.gif');
  });

  it('builds the poster and the raw frame', () => {
    expect(posterArguments({ framePath: 'f.png', outputPath: 'p.png', width: 300 })).toEqual(
      expect.arrayContaining(['-pattern_type', 'none', '-i', 'f.png', 'scale=300:-1:flags=lanczos', '-update', '1', 'p.png'])
    );
    expect(rawFrameArguments('f.png').slice(-5)).toEqual(['-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1']);
  });

  it('keeps the last eight non-empty stderr lines', () => {
    const lines = Array.from({ length: 10 }, (_, index) => `line ${String(index)}`);
    expect(stderrTail(`${lines.join('\r\n')}\n\n`)).toBe(lines.slice(2).join('\n'));
  });
});

describe('locateFfmpeg', () => {
  it('uses ffmpeg on PATH by default', async () => {
    const probe = vi.fn<(command: string) => Promise<string>>().mockResolvedValue('ffmpeg version 7');
    await expect(locateFfmpeg({}, probe)).resolves.toEqual({ command: 'ffmpeg', version: 'ffmpeg version 7' });
    expect(probe).toHaveBeenCalledWith('ffmpeg');
  });

  it('uses the environment variable when set, and ignores it when empty', async () => {
    const probe = vi.fn<(command: string) => Promise<string>>().mockResolvedValue('v');
    await expect(locateFfmpeg({ [FFMPEG_ENV_NAME]: '/opt/ffmpeg' }, probe)).resolves.toMatchObject({ command: '/opt/ffmpeg' });
    await expect(locateFfmpeg({ [FFMPEG_ENV_NAME]: '' }, probe)).resolves.toMatchObject({ command: 'ffmpeg' });
  });

  it('explains a missing ffmpeg and a broken override', async () => {
    const probe = vi.fn<(command: string) => Promise<string>>().mockRejectedValue(new Error('ENOENT\nmore'));
    await expect(locateFfmpeg({}, probe)).rejects.toThrow('ffmpeg was not found on PATH (ENOENT). Install it');
    await expect(locateFfmpeg({ [FFMPEG_ENV_NAME]: '/bad' }, probe)).rejects.toThrow(`${FFMPEG_ENV_NAME}=/bad cannot run (ENOENT)`);
    const throwsText = vi.fn<(command: string) => Promise<string>>().mockRejectedValue(new Error('text'));
    await expect(locateFfmpeg({}, throwsText)).rejects.toThrow('(text)');
  });

  it('reports a non-Error failure', async () => {
    const probe = vi.fn<(command: string) => Promise<string>>().mockRejectedValue('plain');
    await expect(locateFfmpeg({}, probe)).rejects.toThrow('(plain)');
  });

  it('probes for real by default', async () => {
    fakeRun({ stdout: 'ffmpeg version 8.0\nmore' });
    await expect(locateFfmpeg({})).resolves.toEqual({ command: 'ffmpeg', version: 'ffmpeg version 8.0' });
  });
});

describe('probeFfmpeg', () => {
  it('falls back to the command when the output is empty', async () => {
    fakeRun({ stdout: '' });
    await expect(probeFfmpeg('ff')).resolves.toBe('ff');
  });
});

describe('createFfmpegTool', () => {
  it('captures stdout, ignoring stderr', async () => {
    fakeRun({ stderr: 'noise', stdout: 'raw' });
    const tool = createFfmpegTool('ff', 1000);
    expect(tool.command).toBe('ff');
    expect(new TextDecoder().decode(await tool.capture(['-x']))).toBe('raw');
    expect(mocks.execFile).toHaveBeenCalledWith('ff', ['-x'], expect.objectContaining({ timeout: 1000 }), expect.any(Function));
  });

  it('lists the encoders', async () => {
    fakeRun({ stdout: 'libx264' });
    await expect(createFfmpegTool('ff').encoders()).resolves.toBe('libx264');
  });

  it('runs, and fails a run that exited 0 but printed errors', async () => {
    const tool = createFfmpegTool('ff');
    fakeRun({});
    await expect(tool.run(['-a'])).resolves.toBeUndefined();
    fakeRun({ stderr: 'bad frame' });
    await expect(tool.run(['-a'])).rejects.toThrow('ff exited with code 0 but reported errors:\nbad frame');
  });

  it('explains a non-zero exit, a timeout and a spawn failure', async () => {
    const tool = createFfmpegTool('ff', 2000);
    fakeRun({ error: execError({ code: 1 }), stderr: 'boom' });
    await expect(tool.run([])).rejects.toThrow('ff exited with code 1:\nboom');
    fakeRun({ error: execError({ killed: true, signal: 'SIGKILL' }) });
    await expect(tool.run([])).rejects.toThrow('ff did not finish in 2 s and was killed.');
    fakeRun({ error: execError({ code: 'ENOENT', killed: true, signal: 'SIGTERM' }) });
    await expect(tool.run([])).rejects.toThrow('ff could not run (spawn failed).');
  });
});
