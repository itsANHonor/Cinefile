import { describe, expect, it } from 'vitest';
import {
  extractAmazonAsinFromUrl,
  extractAsinFromStoreLinks,
  normalizeAsin,
  normalizeBarcode,
  normalizeCost,
} from '../src/utils/identifiers.util';
import {
  buildCanonicalEditionTagMap,
  normalizeEditionNotes,
  parseEditionTags,
} from '../src/utils/edition-tags.util';
import { calculateSortName } from '../src/utils/sort-name.util';

describe('identifier utilities', () => {
  it('normalizes barcode whitespace and hyphens while rejecting non-strings and empty values', () => {
    expect(normalizeBarcode(' 012-345 678901 ')).toBe('012345678901');
    expect(normalizeBarcode('---')).toBeNull();
    expect(normalizeBarcode(null)).toBeNull();
    expect(normalizeBarcode(123456789012)).toBeNull();
  });

  it('extracts ASINs from international Amazon product URLs and store links', () => {
    expect(extractAmazonAsinFromUrl('https://www.amazon.co.uk/dp/b08dg5hvj6?tag=example')).toBe('B08DG5HVJ6');
    expect(extractAmazonAsinFromUrl('https://example.com/dp/B08DG5HVJ6')).toBeNull();
    expect(
      extractAsinFromStoreLinks([
        { label: 'Retailer', url: 'https://example.com/item/123' },
        { label: 'Amazon', url: 'https://amazon.de/gp/product/b08dg5hvj6' },
      ])
    ).toBe('B08DG5HVJ6');
  });

  it('normalizes explicit ASINs and Amazon URLs', () => {
    expect(normalizeAsin('b08dg5hvj6')).toBe('B08DG5HVJ6');
    expect(normalizeAsin('https://www.amazon.com/dp/B08DG5HVJ6')).toBe('B08DG5HVJ6');
    expect(normalizeAsin('')).toBeNull();
  });

  it('normalizes monetary costs safely', () => {
    expect(normalizeCost('$1,299.499')).toBe(1299.5);
    expect(normalizeCost('29.99')).toBe(29.99);
    expect(normalizeCost(12)).toBe(12);
    expect(normalizeCost('-1')).toBeNull();
    expect(normalizeCost('not a price')).toBeNull();
  });
});

describe('edition tag utilities', () => {
  it('parses comma-separated tags with whitespace cleanup and case-insensitive deduplication', () => {
    expect(parseEditionTags(' Steelbook,  Limited   Edition, steelbook,, ')).toEqual([
      'Steelbook',
      'Limited Edition',
    ]);
    expect(parseEditionTags(['Steelbook, Criterion', 'steelbook'])).toEqual(['Steelbook', 'Criterion']);
  });

  it('canonicalizes edition casing using the most common variant', () => {
    const canonical = buildCanonicalEditionTagMap([
      { edition_notes: 'steelbook' },
      { edition_notes: 'steelbook' },
      { edition_notes: 'Steelbook' },
    ]);

    expect(canonical.get('steelbook')).toBe('steelbook');
    expect(normalizeEditionNotes('STEELBOOK, limited edition', canonical)).toBe('steelbook, limited edition');
  });
});

describe('calculateSortName', () => {
  it('strips leading English articles without altering interior words', () => {
    expect(calculateSortName('The Batman')).toBe('Batman');
    expect(calculateSortName('A Clockwork Orange')).toBe('Clockwork Orange');
    expect(calculateSortName('An American Werewolf')).toBe('American Werewolf');
    expect(calculateSortName('Theatrical')).toBe('Theatrical');
    expect(calculateSortName('')).toBe('');
  });
});
