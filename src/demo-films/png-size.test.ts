import {
  describe,
  expect,
  it
} from 'vitest';

import {
  PNG_HEADER_BYTE_COUNT,
  readPngSize
} from './png-size.ts';

function pngHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(PNG_HEADER_BYTE_COUNT);
  bytes.set([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0x0D, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

describe('readPngSize', () => {
  it('reads the size from the IHDR header', () => {
    expect(readPngSize(pngHeader(640, 480))).toEqual({ height: 480, width: 640 });
  });

  it('reads a header inside a larger buffer', () => {
    const buffer = new Uint8Array(PNG_HEADER_BYTE_COUNT + 4);
    buffer.set(pngHeader(3, 5), 4);
    expect(readPngSize(buffer.subarray(4))).toEqual({ height: 5, width: 3 });
  });

  it('rejects a short buffer', () => {
    expect(() => readPngSize(new Uint8Array(4))).toThrow('Not a PNG');
  });

  it('rejects a wrong signature', () => {
    const bytes = pngHeader(1, 1);
    bytes[0] = 0;
    expect(() => readPngSize(bytes)).toThrow('Not a PNG');
  });

  it('rejects a missing IHDR chunk', () => {
    const bytes = pngHeader(1, 1);
    bytes[12] = 0x41;
    expect(() => readPngSize(bytes)).toThrow('Not a PNG');
  });
});
