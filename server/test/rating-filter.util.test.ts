import { describe, expect, it } from 'vitest';
import { parseRatingParam } from '../src/utils/rating-filter.util';

describe('parseRatingParam', () => {
  it('parses valid comma-separated half-star ratings descending and deduplicates', () => {
    expect(parseRatingParam('3.5, 5, 4.5, 5')).toEqual([5, 4.5, 3.5]);
  });

  it('normalizes decimal ratings to nearest half-star step and ignores invalid entries', () => {
    expect(parseRatingParam('4.49, 0.2, 6, foo, 1')).toEqual([4.5, 1]);
  });

  it('returns empty array for null/undefined/empty input', () => {
    expect(parseRatingParam(undefined)).toEqual([]);
    expect(parseRatingParam(null)).toEqual([]);
    expect(parseRatingParam('')).toEqual([]);
  });
});
