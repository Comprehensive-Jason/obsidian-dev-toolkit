/**
 * @file
 *
 * Reads the pixel size of a PNG from its header, without decoding the picture.
 */

/**
 * The pixel size of a picture.
 */
export interface PngSize {
  /**
   * The height in pixels.
   */
  readonly height: number;

  /**
   * The width in pixels.
   */
  readonly width: number;
}

// eslint-disable-next-line no-magic-numbers -- The eight bytes every PNG opens with, from the PNG specification.
const PNG_SIGNATURE = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
const IHDR_OFFSET = 12;
const WIDTH_OFFSET = 16;
const HEIGHT_OFFSET = 20;

/**
 * The number of bytes {@link readPngSize} needs.
 */
export const PNG_HEADER_BYTE_COUNT = 24;

/**
 * Reads the pixel size of a PNG from its first {@link PNG_HEADER_BYTE_COUNT} bytes.
 *
 * @param bytes - The PNG, or at least its first {@link PNG_HEADER_BYTE_COUNT} bytes.
 * @returns The size.
 * @throws When the bytes are not a PNG.
 */
export function readPngSize(bytes: Uint8Array): PngSize {
  const isPng = bytes.length >= PNG_HEADER_BYTE_COUNT
    && PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)
    && String.fromCodePoint(...bytes.subarray(IHDR_OFFSET, WIDTH_OFFSET)) === 'IHDR';
  if (!isPng) {
    throw new Error('Not a PNG: the signature or the IHDR header is missing.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    height: view.getUint32(HEIGHT_OFFSET),
    width: view.getUint32(WIDTH_OFFSET)
  };
}
