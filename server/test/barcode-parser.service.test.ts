import { describe, expect, it } from 'vitest';
import { parseBarcodeProduct } from '../src/services/barcode-parser.service';

describe('parseBarcodeProduct', () => {
  it('extracts formats, boutique edition metadata, box-set hints, and year from noisy retail titles', () => {
    const parsed = parseBarcodeProduct({
      title: 'Hellraiser: The Scarlet Box (4K UHD + Blu-ray) [Steelbook] (2022)',
      brand: 'Arrow Video',
      offers: [{ title: 'Hellraiser Scarlet Box 4K UHD Blu-ray Steelbook' }],
    });

    expect(parsed.suggestedItemName).toBe('Hellraiser: The Scarlet Box');
    expect(parsed.suggestedFormats).toEqual(['4K UHD', 'Blu-ray']);
    expect(parsed.suggestedEditionTags).toEqual(['Arrow Video', 'Steelbook']);
    expect(parsed.isLikelyBoxSet).toBe(true);
    expect(parsed.collectionQuery).toBeTruthy();
    expect(parsed.yearHint).toBe(2022);
    expect(parsed.alternateQueries).toContain('Hellraiser');
  });

  it('detects combo-pack digital copies without treating the digital copy as a separate movie', () => {
    const parsed = parseBarcodeProduct({
      title: 'The Batman (4K Ultra HD + Blu-ray + Digital HD) (2022)',
      brand: 'Warner Bros',
      offers: [],
    });

    expect(parsed.cleanedQuery).toBe('The Batman');
    expect(parsed.suggestedFormats).toEqual(['4K UHD', 'Blu-ray', 'Digital-HD']);
    expect(parsed.mediaTypeHint).toBe('movie');
    expect(parsed.yearHint).toBe(2022);
  });

  it('detects complete-series TV releases and strips season noise from the lookup query', () => {
    const parsed = parseBarcodeProduct({
      title: 'Breaking Bad: The Complete Series Blu-ray',
      brand: 'Sony Pictures',
      offers: [],
    });

    expect(parsed.cleanedQuery).toBe('Breaking Bad');
    expect(parsed.suggestedFormats).toEqual(['Blu-ray']);
    expect(parsed.mediaTypeHint).toBe('tv');
    expect(parsed.isLikelyBoxSet).toBe(false);
  });

  it('extracts numeric and ordinal season hints', () => {
    const range = parseBarcodeProduct({ title: 'True Detective Seasons 1-2 Blu-ray' });
    const ordinal = parseBarcodeProduct({
      title: 'Planet Earth II: The Complete First Season 4K Ultra HD Blu-ray',
    });

    expect(range.mediaTypeHint).toBe('tv');
    expect(range.seasonHints).toEqual([1, 2]);
    expect(ordinal.mediaTypeHint).toBe('tv');
    expect(ordinal.seasonHints).toEqual([1]);
    expect(ordinal.suggestedFormats).toEqual(['4K UHD']);
  });
});
