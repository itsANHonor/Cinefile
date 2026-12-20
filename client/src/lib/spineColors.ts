import { CustomImage } from '../types';

/**
 * Case edge colors. Blu-ray-only releases ship in the classic translucent
 * blue case; 4K UHD, DVD, and everything else default to black. Users can
 * override per item — these are only the format-derived defaults.
 */
export const CASE_COLOR_BLACK = '#17171a';
export const CASE_COLOR_BLURAY_BLUE = '#0f4c9b';

export const DEFAULT_SPINE_COLOR = '#1e40af';

/**
 * Derive the default case color from the item's formats. Any 4K UHD or DVD
 * presence means a black case; exclusively Blu-ray means the classic blue.
 */
export function defaultCaseColor(formats: string[] | undefined | null): string {
  const normalized = (formats ?? []).map((f) => f.toLowerCase());
  const hasBlackCase = normalized.some((f) => f.includes('4k') || f.includes('uhd') || f.includes('dvd'));
  if (hasBlackCase) return CASE_COLOR_BLACK;
  if (normalized.some((f) => f.includes('blu-ray') || f.includes('bluray'))) {
    return CASE_COLOR_BLURAY_BLUE;
  }
  return CASE_COLOR_BLACK;
}

/** Effective case color: user override wins, otherwise the format default. */
export function resolveCaseColor(caseColor: string | null | undefined, formats: string[] | undefined | null): string {
  return caseColor || defaultCaseColor(formats);
}

/** Find the user-taken photo labeled as the spine shot, if any. */
export function findSpinePhoto(customImages: CustomImage[] | undefined | null): CustomImage | undefined {
  return (customImages ?? []).find((img) => (img.label ?? '').trim().toLowerCase() === 'spine');
}

/**
 * Decide whether the shelf spine should render the spine photo rather than
 * the color representation. 'color' forces colors; otherwise a spine photo
 * wins whenever one exists (null = auto, 'photo' = explicit opt-in).
 */
export function shouldUseSpinePhoto(
  spineDisplay: 'color' | 'photo' | null | undefined,
  customImages: CustomImage[] | undefined | null
): boolean {
  if (spineDisplay === 'color') return false;
  return findSpinePhoto(customImages) !== undefined;
}

/** Convert a hex color to an rgba string with the given alpha. */
export function hexToRgba(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Opacity of the translucent sleeve-color wash over cover art on spines. */
export const SPINE_COVER_TINT_ALPHA = 0.55;

/** Contrast-safe text color for a given background hex color. */
export function getContrastColor(hex: string): string {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const luminance = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return luminance > 0.35 ? '#1a1a2e' : '#f0f0f0';
}
