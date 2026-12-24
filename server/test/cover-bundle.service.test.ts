import { describe, expect, it } from 'vitest';
import {
  extractBlurayPackagingHints,
  parseBlurayOverlayVariants,
} from '../src/services/cover-scraper.service';
import { mergeMissingSideImages } from '../src/services/bulk-artwork.service';

describe('cover bundle & safe merge (Phase 5)', () => {
  it('parses Blu-ray.com multi-overlay variants in preferred display order', () => {
    const html = `
      <a id="largeslipbackimage_overlay"></a>
      <a id="largebackimage_overlay"></a>
      <a id="largefrontimage_overlay"></a>
      <a id="largeslipimage_overlay"></a>
      <a id="largeoverviewimage_overlay"></a>
    `;
    expect(parseBlurayOverlayVariants(html)).toEqual([
      'front',
      'back',
      'slip',
      'slipback',
      'overview',
    ]);
  });

  it('extracts packaging hints from Blu-ray.com HTML', () => {
    const html = 'Limited Edition SteelBook with Slipcover — 2-Disc Criterion Collection Box Set';
    const hints = extractBlurayPackagingHints(html);
    expect(hints).toContain('SteelBook');
    expect(hints).toContain('Slipcover');
    expect(hints).toContain('Criterion');
    expect(hints).toContain('Box Set');
    expect(hints).toContain('2-Disc');
  });

  it('never overwrites existing saved sides when merging missing artwork', () => {
    const existing = [
      { url: '/uploads/user-front.jpg', label: 'Front' },
      { url: '/uploads/user-spine.jpg', label: 'Spine' },
    ];
    const incoming = [
      { url: '/uploads/scraped-front.jpg', label: 'Front' },
      { url: '/uploads/scraped-back.jpg', label: 'Back' },
      { url: '/uploads/scraped-spine.jpg', label: 'spine' },
      { url: '/uploads/scraped-slip.jpg', label: 'Slipcover' },
    ];

    const { merged, addedCount } = mergeMissingSideImages(existing, incoming);
    expect(addedCount).toBe(2);
    expect(merged).toEqual([
      { url: '/uploads/user-front.jpg', label: 'Front' },
      { url: '/uploads/user-spine.jpg', label: 'Spine' },
      { url: '/uploads/scraped-back.jpg', label: 'Back' },
      { url: '/uploads/scraped-slip.jpg', label: 'Slipcover' },
    ]);
  });
});
