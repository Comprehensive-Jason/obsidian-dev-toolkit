import process from 'node:process';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { runReleaseCiCli } from './release-ci-cli.ts';
import {
  releaseOnCi,
  ReleaseOnCiExitCode
} from './release-ci.ts';

vi.mock('./release-ci.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./release-ci.ts')>()),
  releaseOnCi: vi.fn()
}));

const releaseOnCiMock = vi.mocked(releaseOnCi);

describe('runReleaseCiCli', () => {
  let stdout: ReturnType<typeof vi.spyOn>;
  let stderr: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    releaseOnCiMock.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should pass the bump and options and print a published release to stdout', async () => {
    releaseOnCiMock.mockResolvedValue({ exitCode: ReleaseOnCiExitCode.Published, failedJobs: [], message: 'Released 1.0.0.' });

    expect(await runReleaseCiCli(['patch', '--dry-run', '--ref', 'next', '--workflow', 'cut.yml'])).toBe(0);
    expect(releaseOnCiMock).toHaveBeenCalledWith({ bump: 'patch', isDryRun: true, ref: 'next', workflow: 'cut.yml' });
    expect(stdout).toHaveBeenCalledWith('Released 1.0.0.\n');
  });

  it('should print a red run to stderr and return its exit code', async () => {
    releaseOnCiMock.mockResolvedValue({ exitCode: ReleaseOnCiExitCode.RunFailed, failedJobs: ['gate'], message: 'red' });

    expect(await runReleaseCiCli(['minor'])).toBe(1);
    expect(releaseOnCiMock).toHaveBeenCalledWith({ bump: 'minor', isDryRun: false });
    expect(stderr).toHaveBeenCalledWith('red\n');
  });

  it.each([
    [[], 'Expected exactly one bump.'],
    [['patch', 'minor'], 'Expected exactly one bump.']
  ])('should return 2 with the usage for %j', async ($arguments, message) => {
    expect(await runReleaseCiCli($arguments)).toBe(2);
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining(`${message}\nUsage: release:ci`));
    expect(releaseOnCiMock).not.toHaveBeenCalled();
  });

  it('should return 2 on an unknown option', async () => {
    expect(await runReleaseCiCli(['patch', '--nope'])).toBe(2);
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining('--nope'));
  });
});
