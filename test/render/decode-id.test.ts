import { describe, expect, it } from 'vitest';
import { decodeId } from '../../render-page/measure.ts';

describe('ID pass decoding', () => {
  it('reads a subject number from red and green', () => {
    expect(decodeId(3, 0, 5)).toBe(3);
    expect(decodeId(2, 1, 300)).toBe(258);
  });

  it('treats a number past the last subject as background instead of crashing the measurement', () => {
    expect(decodeId(9, 0, 2)).toBe(0);
    expect(decodeId(255, 255, 2)).toBe(0);
  });
});
