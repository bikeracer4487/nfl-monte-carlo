import { describe, expect, it } from 'vitest';
import { formatProbability } from './format';

describe('formatProbability', () => {
  it('shows one decimal', () => {
    expect(formatProbability(0.4567)).toBe('45.7%');
    expect(formatProbability(0.001)).toBe('0.1%');
    expect(formatProbability(0.999)).toBe('99.9%');
  });

  it('keeps 0.0% and 100.0% for exact results', () => {
    expect(formatProbability(0)).toBe('0.0%');
    expect(formatProbability(1)).toBe('100.0%');
  });

  it('marks results that only round to 0 or 100', () => {
    expect(formatProbability(4 / 10000)).toBe('<0.1%');
    expect(formatProbability(1 / 100000)).toBe('<0.1%');
    expect(formatProbability(9998 / 10000)).toBe('>99.9%');
    expect(formatProbability(99999 / 100000)).toBe('>99.9%');
  });
});
