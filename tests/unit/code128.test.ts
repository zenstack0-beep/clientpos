import { describe, expect, it } from 'vitest';
import { canEncodeCode128B, encodeCode128B, getCode128Pattern } from '@/lib/catalog/code128';

describe('Code 128 set B barcode generation', () => {
  it('encodes printable characters with a weighted modulo-103 check symbol and stop code', () => {
    expect(encodeCode128B('ABC')).toEqual([104, 33, 34, 35, 1, 106]);
    expect(getCode128Pattern(104)).toBe('211214');
    expect(getCode128Pattern(106)).toBe('2331112');
    expect(Array.from({ length: 107 }, (_, symbol) => getCode128Pattern(symbol)).every(Boolean)).toBe(true);
  });

  it('preserves the exact case and value used by SKU and barcode lookup', () => {
    expect(encodeCode128B('Ab-19_x')).toHaveLength(10);
    expect(encodeCode128B('a')[1]).toBe('a'.charCodeAt(0) - 32);
  });

  it('limits print-ready codes to 24 printable ASCII characters', () => {
    expect(canEncodeCode128B('A'.repeat(24))).toBe(true);
    expect(canEncodeCode128B('A'.repeat(25))).toBe(false);
    expect(canEncodeCode128B('line\nbreak')).toBe(false);
    expect(canEncodeCode128B('fish🐟')).toBe(false);
    expect(() => encodeCode128B('')).toThrow('printable ASCII code');
  });
});
