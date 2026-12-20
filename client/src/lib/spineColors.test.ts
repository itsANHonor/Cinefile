import { describe, expect, it } from 'vitest';
import {
  CASE_COLOR_BLACK,
  CASE_COLOR_BLURAY_BLUE,
  defaultCaseColor,
  findSpinePhoto,
  resolveCaseColor,
  shouldUseSpinePhoto,
} from './spineColors';

describe('defaultCaseColor', () => {
  it('is blue for Blu-ray-only formats', () => {
    expect(defaultCaseColor(['Blu-ray'])).toBe(CASE_COLOR_BLURAY_BLUE);
    expect(defaultCaseColor(['3D Blu-ray'])).toBe(CASE_COLOR_BLURAY_BLUE);
  });

  it('is black whenever 4K UHD or DVD is present', () => {
    expect(defaultCaseColor(['4K UHD'])).toBe(CASE_COLOR_BLACK);
    expect(defaultCaseColor(['4K UHD', 'Blu-ray'])).toBe(CASE_COLOR_BLACK);
    expect(defaultCaseColor(['DVD'])).toBe(CASE_COLOR_BLACK);
    expect(defaultCaseColor(['Blu-ray', 'DVD'])).toBe(CASE_COLOR_BLACK);
  });

  it('falls back to black for other or empty formats', () => {
    expect(defaultCaseColor(['LaserDisc'])).toBe(CASE_COLOR_BLACK);
    expect(defaultCaseColor([])).toBe(CASE_COLOR_BLACK);
    expect(defaultCaseColor(undefined)).toBe(CASE_COLOR_BLACK);
  });
});

describe('resolveCaseColor', () => {
  it('prefers the user override over the format default', () => {
    expect(resolveCaseColor('#ff0000', ['Blu-ray'])).toBe('#ff0000');
    expect(resolveCaseColor(null, ['Blu-ray'])).toBe(CASE_COLOR_BLURAY_BLUE);
    expect(resolveCaseColor(undefined, ['4K UHD'])).toBe(CASE_COLOR_BLACK);
  });
});

describe('spine photo resolution', () => {
  const withSpine = [{ url: '/uploads/front.jpg', label: 'Front' }, { url: '/uploads/spine.jpg', label: 'Spine' }];

  it('finds the photo labeled Spine case-insensitively', () => {
    expect(findSpinePhoto(withSpine)?.url).toBe('/uploads/spine.jpg');
    expect(findSpinePhoto([{ url: '/u/s.jpg', label: 'spine' }])?.url).toBe('/u/s.jpg');
    expect(findSpinePhoto([{ url: '/u/f.jpg', label: 'Front' }])).toBeUndefined();
    expect(findSpinePhoto(undefined)).toBeUndefined();
  });

  it('uses the photo in auto and photo modes, but never in color mode', () => {
    expect(shouldUseSpinePhoto(null, withSpine)).toBe(true);
    expect(shouldUseSpinePhoto('photo', withSpine)).toBe(true);
    expect(shouldUseSpinePhoto('color', withSpine)).toBe(false);
    // No spine photo available: always color regardless of mode
    expect(shouldUseSpinePhoto('photo', [{ url: '/u/f.jpg', label: 'Front' }])).toBe(false);
    expect(shouldUseSpinePhoto(null, undefined)).toBe(false);
  });
});
