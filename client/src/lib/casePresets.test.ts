import { describe, expect, it } from 'vitest';
import {
  CASE_PRESETS,
  CASE_TYPE_KEYS,
  DEFAULT_CASE_GAP_MM,
  SLIPCOVER_OFFSET_MM,
  findRedundantPackagingTags,
  isValidCaseType,
  mmToUnit,
  recommendCaseType,
  resolveItemDimensionsMm,
  resolveItemSidePhotos,
  stripRedundantPackagingTags,
  unitToMm,
} from './casePresets';

describe('casePresets registry & helpers', () => {
  it('defines all 17 canonical case archetypes with positive mm dimensions', () => {
    expect(CASE_TYPE_KEYS).toHaveLength(17);
    expect(CASE_TYPE_KEYS).toContain('custom_box');
    for (const key of CASE_TYPE_KEYS) {
      const preset = CASE_PRESETS[key];
      expect(preset.widthMm).toBeGreaterThan(0);
      expect(preset.heightMm).toBeGreaterThan(0);
      expect(preset.depthMm).toBeGreaterThan(0);
      expect(isValidCaseType(key)).toBe(true);
    }
    expect(isValidCaseType('unknown_box')).toBe(false);
    expect(DEFAULT_CASE_GAP_MM).toBe(1.0);
  });

  it('marks variable packaging presets correctly', () => {
    expect(CASE_PRESETS.digipack.variableSize).toBe(true);
    expect(CASE_PRESETS.box_set_bluray.variableSize).toBe(true);
    expect(CASE_PRESETS.box_set_dvd.variableSize).toBe(true);
    expect(CASE_PRESETS.custom_box.variableSize).toBe(true);
    expect(CASE_PRESETS.laserdisc_gatefold.variableSize).toBe(true);
    expect(CASE_PRESETS.bluray_keep.variableSize).toBe(false);
    expect(CASE_PRESETS.steelbook_g2.variableSize).toBe(false);
  });

  it('recommends case types with confidence and human-readable reasons', () => {
    const steel = recommendCaseType({
      physical_format: ['4K UHD'],
      edition_notes: 'Steelbook, Slipcover, Best Buy Steelbook, Criterion Collection',
    });
    expect(steel.caseType).toBe('steelbook_g2');
    expect(steel.hasSlipcover).toBe(true);
    expect(steel.confidence).toBe('high');
    expect(steel.reasons.length).toBeGreaterThan(0);
    // Only exact pure-packaging tags are flagged as redundant
    expect(steel.redundantTags).toEqual(['Steelbook', 'Slipcover']);

    const crit = recommendCaseType({
      physical_format: ['Blu-ray'],
      edition_notes: 'Criterion Collection',
    });
    expect(crit.caseType).toBe('criterion_clear');
    expect(crit.redundantTags).toEqual([]);

    const dvdSteel = recommendCaseType({
      physical_format: ['DVD'],
      edition_notes: 'Steelbook',
    });
    expect(dvdSteel.caseType).toBe('steelbook_g1');

    const vhs = recommendCaseType({ physical_format: ['VHS'] });
    expect(vhs.caseType).toBe('vhs_slipcase');

    const ld = recommendCaseType({ physical_format: ['LaserDisc'], thickness_units: 2 });
    expect(ld.caseType).toBe('laserdisc_gatefold');
  });

  it('strips only exact pure-packaging tags when opted in', () => {
    const raw = 'Steelbook, Best Buy Steelbook, Criterion Collection, Slipcover, Damaged corner';
    expect(findRedundantPackagingTags(raw)).toEqual(['Steelbook', 'Slipcover']);
    expect(stripRedundantPackagingTags(raw)).toBe(
      'Best Buy Steelbook, Criterion Collection, Damaged corner'
    );
    expect(stripRedundantPackagingTags(raw, ['Steelbook'])).toBe(
      'Best Buy Steelbook, Criterion Collection, Slipcover, Damaged corner'
    );
    // Boutique/compound tags cannot be stripped via this helper even if passed
    expect(stripRedundantPackagingTags(raw, ['Criterion Collection'])).toBe(raw);
  });

  it('resolves per-axis custom overrides independently and applies slipcover offsets', () => {
    const resolved = resolveItemDimensionsMm({
      physical_format: ['4K UHD'],
      case_type: 'box_set_bluray',
      has_slipcover: false,
      thickness_units: 3,
      width_mm: 68.5,
      height_mm: null,
      depth_mm: 215,
    });
    expect(resolved.caseTypeConfirmed).toBe(true);
    expect(resolved.effectiveCaseType).toBe('box_set_bluray');
    expect(resolved.widthMm).toBe(68.5);
    expect(resolved.heightMm).toBe(CASE_PRESETS.box_set_bluray.heightMm);
    expect(resolved.depthMm).toBe(215);
    expect(resolved.hasCustomWidth).toBe(true);
    expect(resolved.hasCustomHeight).toBe(false);
    expect(resolved.hasCustomDepth).toBe(true);

    const slipped = resolveItemDimensionsMm({
      physical_format: ['Blu-ray'],
      case_type: 'bluray_keep',
      has_slipcover: true,
    });
    expect(slipped.effectiveHasSlipcover).toBe(true);
    expect(slipped.widthMm).toBe(CASE_PRESETS.bluray_keep.widthMm + SLIPCOVER_OFFSET_MM.widthMm);
    expect(slipped.heightMm).toBe(CASE_PRESETS.bluray_keep.heightMm + SLIPCOVER_OFFSET_MM.heightMm);
    expect(slipped.depthMm).toBe(CASE_PRESETS.bluray_keep.depthMm + SLIPCOVER_OFFSET_MM.depthMm);
  });

  it('extracts multi-side package photos with front fallback', () => {
    const photos = resolveItemSidePhotos({
      custom_images: [
        { url: '/uploads/front.jpg', label: 'Front' },
        { url: '/uploads/back.jpg', label: 'Back' },
        { url: '/uploads/spine.jpg', label: 'Spine' },
        { url: '/uploads/slip.jpg', label: 'Slipcover' },
        { url: '/uploads/slipback.jpg', label: 'Slipcover Back' },
        { url: '/uploads/slipspine.jpg', label: 'Slipcover Spine' },
      ],
    });
    expect(photos).toEqual({
      front: '/uploads/front.jpg',
      back: '/uploads/back.jpg',
      spine: '/uploads/spine.jpg',
      slipcover: '/uploads/slip.jpg',
      slipcoverBack: '/uploads/slipback.jpg',
      slipcoverSpine: '/uploads/slipspine.jpg',
    });

    // When only non-front package photos exist (e.g. Back/Spine), fall back to the movie poster
    const posterFallback = resolveItemSidePhotos({
      custom_images: [{ url: '/uploads/back.jpg', label: 'Back' }],
      custom_image_url: '/uploads/back.jpg',
      media: [{ cover_art_url: 'https://image.tmdb.org/t/p/w500/abc.jpg' }],
    });
    expect(posterFallback.front).toBe('https://image.tmdb.org/t/p/w500/abc.jpg');
    expect(posterFallback.back).toBe('/uploads/back.jpg');

    // Unlabeled legacy custom photo still serves as front cover fallback
    const unlabeledFallback = resolveItemSidePhotos({
      custom_images: [{ url: '/uploads/legacy-cover.jpg' }],
      media: [{ cover_art_url: 'https://image.tmdb.org/t/p/w500/abc.jpg' }],
    });
    expect(unlabeledFallback.front).toBe('/uploads/legacy-cover.jpg');
  });

  it('converts cleanly between mm, cm, and in', () => {
    expect(mmToUnit(25.4, 'in')).toBe(1);
    expect(unitToMm(1, 'in')).toBe(25.4);
    expect(mmToUnit(171.5, 'cm')).toBe(17.15);
    expect(unitToMm(17.15, 'cm')).toBe(171.5);
    expect(mmToUnit(12.54, 'mm')).toBe(12.5);
  });
});
