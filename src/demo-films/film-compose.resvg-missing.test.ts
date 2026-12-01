import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { loadResvgRenderer } from './film-compose.ts';

vi.mock('@resvg/resvg-js', () => {
  throw new Error('Cannot find module @resvg/resvg-js');
});

describe('loadResvgRenderer without @resvg/resvg-js', () => {
  it('names the install line', async () => {
    await expect(loadResvgRenderer()).rejects.toThrow('npm install --save-dev @resvg/resvg-js');
  });
});
