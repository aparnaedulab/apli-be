import { describe, expect, it } from 'vitest';
import { formatBits, penalty, qrMatrix, qrSvg, reedSolomon } from '../src/lib/qr.js';

/**
 * A decoder written separately from the encoder, for versions 2-6 at level M:
 * reads the format bits, finds the mask they name, unmasks, walks the modules
 * and returns the text. Error correction is not used - a code that decodes
 * this way has every module where it should be.
 */
function decode(m: boolean[][]): string {
  const size = m.length;
  const version = (size - 17) / 4;
  let fmt = 0;
  for (const [x, y] of [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]] as const)
    fmt |= (m[y]![x] ? 1 : 0) << [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]].findIndex(([a, b]) => a === x && b === y);
  fmt ^= 0x5412;
  expect(fmt >>> 13).toBe(0); // level M
  const mask = (fmt >>> 10) & 7;
  const a = size - 7; // alignment centre for versions 2-6
  const isFunction = (x: number, y: number) =>
    (x < 9 && y < 9) || (x >= size - 8 && y < 9) || (x < 9 && y >= size - 8) || x === 6 || y === 6 || (version > 1 && Math.abs(x - a) <= 2 && Math.abs(y - a) <= 2);
  const flip = [
    (x: number, y: number) => (x + y) % 2 === 0, (_x: number, y: number) => y % 2 === 0, (x: number) => x % 3 === 0,
    (x: number, y: number) => (x + y) % 3 === 0, (x: number, y: number) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
    (x: number, y: number) => ((x * y) % 2) + ((x * y) % 3) === 0, (x: number, y: number) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
    (x: number, y: number) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ][mask]!;
  const bits: number[] = [];
  let upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let k = 0; k < size; k++) {
      const y = upward ? size - 1 - k : k;
      for (const x of [col, col - 1]) if (!isFunction(x, y)) bits.push((m[y]![x] !== flip(x, y)) ? 1 : 0);
    }
    upward = !upward;
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(bits.slice(i, i + 8).reduce((p, b) => (p << 1) | b, 0));
  // Undo the interleaving of the data codewords.
  const blocks = { 2: 1, 3: 1, 4: 2, 5: 2, 6: 4 }[version]!;
  const dataLen = { 2: 28, 3: 44, 4: 64, 5: 86, 6: 108 }[version]!;
  const per = dataLen / blocks;
  const data: number[] = [];
  for (let b = 0; b < blocks; b++) for (let i = 0; i < per; i++) data.push(bytes[i * blocks + b]!);
  const stream = data.flatMap((b) => Array.from({ length: 8 }, (_, i) => (b >>> (7 - i)) & 1));
  const read = (from: number, n: number) => stream.slice(from, from + n).reduce((p, b) => (p << 1) | b, 0);
  expect(read(0, 4)).toBe(0b0100); // byte mode
  const len = read(4, 8);
  return new TextDecoder().decode(new Uint8Array(Array.from({ length: len }, (_, i) => read(12 + i * 8, 8))));
}

/** Checked against the standard's worked examples: the codewords, the format bits, and the fixed patterns. */
describe('QR codes', () => {
  it('computes Reed-Solomon codewords as in the standard example', () => {
    // "HELLO WORLD", version 1-M: the 16 data codewords and their 10 EC codewords.
    const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
    expect(reedSolomon(data, 10)).toEqual([196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  });

  it('computes the format bits from the standard table', () => {
    expect(formatBits(0, 0).toString(2).padStart(15, '0')).toBe('101010000010010'); // M, mask 0
    expect(formatBits(0, 1).toString(2).padStart(15, '0')).toBe('111011111000100'); // L, mask 0
    expect(formatBits(5, 0).toString(2).padStart(15, '0')).toBe('100000011001110'); // M, mask 5
    expect(formatBits(7, 0).toString(2).padStart(15, '0')).toBe('100101010100000'); // M, mask 7
    expect(formatBits(3, 3).toString(2).padStart(15, '0')).toBe('011101000000110'); // Q, mask 3
  });

  it('lays out a version 4 code for a check link', () => {
    const url = 'https://apli.example.in/certificates/LTR-ABCD-EFGH';
    const m = qrMatrix(url);
    expect(m.length).toBe(33); // 51 bytes fits version 4-M (62)
    const size = m.length;
    // Finder patterns: dark ring, light ring, dark 3x3 core, at three corners.
    for (const [x0, y0] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
      expect(m[y0!]![x0!]).toBe(true);
      expect(m[y0! + 1]![x0! + 1]).toBe(false);
      expect(m[y0! + 3]![x0! + 3]).toBe(true);
    }
    // Timing pattern alternates; the dark module is set.
    expect(m[6]!.slice(8, size - 8)).toEqual(Array.from({ length: size - 16 }, (_, i) => (i + 8) % 2 === 0));
    expect(m[size - 8]![8]).toBe(true);
    // Both copies of the format bits agree: bits 0-7 down column 8 at the top left, and along row 8 at the top right.
    const a = [0, 1, 2, 3, 4, 5, 7, 8].map((y) => m[y]![8]);
    const b = Array.from({ length: 8 }, (_, i) => m[8]![size - 1 - i]);
    expect(a).toEqual(b);
    expect(penalty(m)).toBeGreaterThan(0);
    expect(qrSvg(url)).toMatch(/^<svg[^>]+viewBox="0 0 41 41"/);
    expect(() => qrMatrix('x'.repeat(107))).toThrow(/Too long/);
  });

  it('decodes back to the text, at every version it makes', () => {
    const versions = new Set<number>();
    for (const text of ['https://apli.in/c/A1', 'https://apli.example.in/certificates/' + 'Z'.repeat(33), 'https://apli.example.in/c/AB', 'https://apli.example.in/certificates/APLI-AB12-CD34', 'https://apli.example.in/certificates/LTR-ABCD-EFGH?from=letter', 'https://apli.example.in/certificates/' + 'X'.repeat(48), 'https://apli.example.in/certificates/' + 'Y'.repeat(68)]) {
      const m = qrMatrix(text);
      expect(decode(m)).toBe(text);
      versions.add((m.length - 17) / 4);
    }
    expect([...versions].sort()).toEqual([2, 3, 4, 5, 6]);
  });
});
