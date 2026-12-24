import { STANDARD_UNIT_MM } from '../constants';
import { parseEditionTags } from './edition-tags.util';
import { CustomImageEntry, parseCustomImagesFromRow } from './custom-images.util';

export const DEFAULT_CASE_GAP_MM = 1.0;

export const SLIPCOVER_OFFSET_MM = {
  widthMm: 1.6,
  heightMm: 2.0,
  depthMm: 1.5,
} as const;

export type DimensionUnit = 'mm' | 'cm' | 'in';

export type CaseType =
  | 'bluray_keep'
  | 'bluray_keep_thick'
  | 'uhd_keep'
  | 'steelbook_g2'
  | 'criterion_clear'
  | 'dvd_keep'
  | 'dvd_slim'
  | 'steelbook_g1'
  | 'digipack'
  | 'box_set_bluray'
  | 'box_set_dvd'
  | 'custom_box'
  | 'vhs_slipcase'
  | 'vhs_clamshell'
  | 'laserdisc_single'
  | 'laserdisc_gatefold'
  | 'digital_only';

export type CasePresetCategory = 'bluray_uhd' | 'dvd' | 'box_sets' | 'vintage_other';

export interface CasePreset {
  key: CaseType;
  label: string;
  shortLabel: string;
  category: CasePresetCategory;
  widthMm: number;  // Spine thickness along shelf (X)
  heightMm: number; // Standing height (Y)
  depthMm: number;  // Cover width / shelf depth (Z)
  variableSize: boolean;
  defaultShellColor: string;
  material: 'gloss_plastic' | 'satin_plastic' | 'metal' | 'clear_acrylic' | 'cardboard' | 'vinyl';
  supportsSlipcover: boolean;
}

export const CASE_PRESETS: Record<CaseType, CasePreset> = {
  bluray_keep: {
    key: 'bluray_keep',
    label: 'Standard Blu-ray Case (US Viva Elite)',
    shortLabel: 'Blu-ray Keep',
    category: 'bluray_uhd',
    widthMm: 12.5,
    heightMm: 171.5,
    depthMm: 135.0,
    variableSize: false,
    defaultShellColor: '#0f4c9b',
    material: 'gloss_plastic',
    supportsSlipcover: true,
  },
  bluray_keep_thick: {
    key: 'bluray_keep_thick',
    label: 'Thick / UK / Multi-Disc Blu-ray',
    shortLabel: 'Thick Blu-ray',
    category: 'bluray_uhd',
    widthMm: 14.5,
    heightMm: 171.5,
    depthMm: 135.0,
    variableSize: false,
    defaultShellColor: '#0f4c9b',
    material: 'gloss_plastic',
    supportsSlipcover: true,
  },
  uhd_keep: {
    key: 'uhd_keep',
    label: 'Standard 4K UHD Case',
    shortLabel: '4K UHD Keep',
    category: 'bluray_uhd',
    widthMm: 12.5,
    heightMm: 171.5,
    depthMm: 135.0,
    variableSize: false,
    defaultShellColor: '#17171a',
    material: 'satin_plastic',
    supportsSlipcover: true,
  },
  steelbook_g2: {
    key: 'steelbook_g2',
    label: 'SteelBook (Blu-ray / 4K G2)',
    shortLabel: 'SteelBook G2',
    category: 'bluray_uhd',
    widthMm: 15.0,
    heightMm: 171.4,
    depthMm: 136.0,
    variableSize: false,
    defaultShellColor: '#2b2d33',
    material: 'metal',
    supportsSlipcover: true,
  },
  criterion_clear: {
    key: 'criterion_clear',
    label: 'Criterion / Scanavo Clear Case',
    shortLabel: 'Criterion Clear',
    category: 'bluray_uhd',
    widthMm: 14.0,
    heightMm: 171.5,
    depthMm: 135.0,
    variableSize: false,
    defaultShellColor: '#dce3ec',
    material: 'clear_acrylic',
    supportsSlipcover: true,
  },
  dvd_keep: {
    key: 'dvd_keep',
    label: 'Standard DVD Keep Case (Amaray)',
    shortLabel: 'DVD Keep',
    category: 'dvd',
    widthMm: 14.0,
    heightMm: 190.0,
    depthMm: 135.0,
    variableSize: false,
    defaultShellColor: '#1a1a1d',
    material: 'satin_plastic',
    supportsSlipcover: true,
  },
  dvd_slim: {
    key: 'dvd_slim',
    label: 'Slim DVD Case',
    shortLabel: 'Slim DVD',
    category: 'dvd',
    widthMm: 7.5,
    heightMm: 190.0,
    depthMm: 135.0,
    variableSize: false,
    defaultShellColor: '#1a1a1d',
    material: 'satin_plastic',
    supportsSlipcover: false,
  },
  steelbook_g1: {
    key: 'steelbook_g1',
    label: 'SteelBook (DVD G1)',
    shortLabel: 'SteelBook G1',
    category: 'dvd',
    widthMm: 15.0,
    heightMm: 190.0,
    depthMm: 136.0,
    variableSize: false,
    defaultShellColor: '#2b2d33',
    material: 'metal',
    supportsSlipcover: true,
  },
  digipack: {
    key: 'digipack',
    label: 'Digipack / Mediabook',
    shortLabel: 'Digipack',
    category: 'box_sets',
    widthMm: 18.0,
    heightMm: 172.0,
    depthMm: 137.0,
    variableSize: true,
    defaultShellColor: '#26262a',
    material: 'cardboard',
    supportsSlipcover: true,
  },
  box_set_bluray: {
    key: 'box_set_bluray',
    label: 'Blu-ray / 4K Box Set / Slipbox',
    shortLabel: 'BD/4K Box Set',
    category: 'box_sets',
    widthMm: 30.0,
    heightMm: 174.0,
    depthMm: 138.0,
    variableSize: true,
    defaultShellColor: '#1f1f24',
    material: 'cardboard',
    supportsSlipcover: false,
  },
  box_set_dvd: {
    key: 'box_set_dvd',
    label: 'DVD Box Set / TV Season Set',
    shortLabel: 'DVD Box Set',
    category: 'box_sets',
    widthMm: 32.0,
    heightMm: 193.0,
    depthMm: 138.0,
    variableSize: true,
    defaultShellColor: '#1f1f24',
    material: 'cardboard',
    supportsSlipcover: false,
  },
  custom_box: {
    key: 'custom_box',
    label: "Custom / Oversized Collector's Box",
    shortLabel: 'Custom Box',
    category: 'box_sets',
    widthMm: 35.0,
    heightMm: 190.0,
    depthMm: 145.0,
    variableSize: true,
    defaultShellColor: '#242228',
    material: 'cardboard',
    supportsSlipcover: false,
  },
  vhs_slipcase: {
    key: 'vhs_slipcase',
    label: 'VHS Cardboard Slipcase',
    shortLabel: 'VHS Slipcase',
    category: 'vintage_other',
    widthMm: 25.4,
    heightMm: 190.5,
    depthMm: 104.8,
    variableSize: false,
    defaultShellColor: '#2a2623',
    material: 'cardboard',
    supportsSlipcover: false,
  },
  vhs_clamshell: {
    key: 'vhs_clamshell',
    label: 'VHS Plastic Clamshell',
    shortLabel: 'VHS Clamshell',
    category: 'vintage_other',
    widthMm: 29.0,
    heightMm: 204.0,
    depthMm: 122.0,
    variableSize: false,
    defaultShellColor: '#f0efe9',
    material: 'vinyl',
    supportsSlipcover: false,
  },
  laserdisc_single: {
    key: 'laserdisc_single',
    label: 'LaserDisc Jacket (12")',
    shortLabel: 'LaserDisc',
    category: 'vintage_other',
    widthMm: 5.0,
    heightMm: 314.0,
    depthMm: 314.0,
    variableSize: false,
    defaultShellColor: '#262421',
    material: 'cardboard',
    supportsSlipcover: false,
  },
  laserdisc_gatefold: {
    key: 'laserdisc_gatefold',
    label: 'LaserDisc Gatefold / Box',
    shortLabel: 'LD Gatefold',
    category: 'vintage_other',
    widthMm: 10.0,
    heightMm: 314.0,
    depthMm: 314.0,
    variableSize: true,
    defaultShellColor: '#262421',
    material: 'cardboard',
    supportsSlipcover: false,
  },
  digital_only: {
    key: 'digital_only',
    label: 'Digital-Only Release',
    shortLabel: 'Digital',
    category: 'vintage_other',
    widthMm: 10.0,
    heightMm: 171.5,
    depthMm: 135.0,
    variableSize: false,
    defaultShellColor: '#312e81',
    material: 'clear_acrylic',
    supportsSlipcover: false,
  },
};

export const CASE_TYPE_KEYS = Object.keys(CASE_PRESETS) as CaseType[];

export function isValidCaseType(value: unknown): value is CaseType {
  return typeof value === 'string' && value in CASE_PRESETS;
}

/**
 * Exact pure-packaging edition tags eligible for opt-in cleanup once
 * an explicit `case_type` / `has_slipcover` is declared.
 * Boutique labels and compound tags (e.g. "Criterion Collection",
 * "Best Buy Steelbook") are intentionally excluded.
 */
const PURE_PACKAGING_TAG_SET = new Set([
  'steelbook',
  'slipcover',
  'digipack',
  'box set',
]);

export function findRedundantPackagingTags(editionNotes: unknown): string[] {
  const tags = parseEditionTags(editionNotes);
  return tags.filter((tag) => PURE_PACKAGING_TAG_SET.has(tag.toLowerCase()));
}

export function stripRedundantPackagingTags(
  editionNotes: unknown,
  tagsToRemove?: string[]
): string | null {
  const tags = parseEditionTags(editionNotes);
  if (tags.length === 0) return null;

  const removeSet =
    tagsToRemove && tagsToRemove.length > 0
      ? new Set(
          tagsToRemove
            .map((t) => t.trim().toLowerCase())
            .filter((t) => PURE_PACKAGING_TAG_SET.has(t))
        )
      : PURE_PACKAGING_TAG_SET;

  const kept = tags.filter((tag) => !removeSet.has(tag.toLowerCase()));
  return kept.length > 0 ? kept.join(', ') : null;
}

export interface CaseInferenceInput {
  physical_format?: string[] | string | null;
  edition_notes?: string | null;
  thickness_units?: number | null;
  width_mm?: number | null;
  height_mm?: number | null;
  depth_mm?: number | null;
  case_type?: string | null;
  has_slipcover?: boolean | number | null;
  custom_images?: CustomImageEntry[] | string | null;
  custom_image_url?: string | null;
  media_count?: number | null;
  media?: Array<{ cover_art_url?: string | null }> | null;
}

export interface CaseTypeRecommendation {
  caseType: CaseType;
  hasSlipcover: boolean;
  confidence: 'high' | 'medium' | 'default';
  reasons: string[];
  redundantTags: string[];
}

function parseFormats(raw: unknown): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map(String) : [raw];
    } catch {
      return raw.split(',').map((s) => s.trim()).filter(Boolean);
    }
  }
  return [];
}

function parseImages(input: CaseInferenceInput): CustomImageEntry[] {
  if (Array.isArray(input.custom_images)) return input.custom_images;
  return parseCustomImagesFromRow(input.custom_images, input.custom_image_url);
}

/**
 * Infer a recommended `case_type` and `has_slipcover` from existing metadata.
 * Non-destructive: surfaces as "Recommended" in UI until the user declares.
 */
export function recommendCaseType(item: CaseInferenceInput): CaseTypeRecommendation {
  const formats = parseFormats(item.physical_format).map((f) => f.trim());
  const formatSet = new Set(formats.map((f) => f.toLowerCase()));
  const tags = parseEditionTags(item.edition_notes);
  const tagLower = tags.map((t) => t.toLowerCase());
  const images = parseImages(item);
  const thickness = Number(item.thickness_units) || 1;
  const mediaCount = item.media_count ?? item.media?.length ?? 1;

  const redundantTags = findRedundantPackagingTags(item.edition_notes);
  const reasons: string[] = [];

  const isUhd = formatSet.has('4k uhd');
  const isBluray = formatSet.has('blu-ray') || formatSet.has('3d blu-ray');
  const isDvd = formatSet.has('dvd');
  const isVhs = formatSet.has('vhs');
  const isLaserDisc = formatSet.has('laserdisc');
  const isDigitalOnly =
    formats.length > 0 &&
    !isUhd &&
    !isBluray &&
    !isDvd &&
    !isVhs &&
    !isLaserDisc &&
    formats.every((f) => f.toLowerCase().startsWith('digital'));

  const hasTagMatching = (re: RegExp) => tags.find((t) => re.test(t));
  const steelbookTag = hasTagMatching(/\bsteel\s*book\b/i);
  const digipackTag = hasTagMatching(/\b(digipack|digipak|mediabook)\b/i);
  const boxSetTag = hasTagMatching(/\bbox\s*set\b/i);
  const criterionTag = hasTagMatching(/\bcriterion\b/i);
  const slipcoverTag = hasTagMatching(/\bslip\s*(cover|case)?\b/i);
  const clamshellTag = hasTagMatching(/\bclamshell\b/i);
  const gatefoldTag = hasTagMatching(/\b(gatefold|box)\b/i);
  const slimTag = hasTagMatching(/\bslim\b/i);

  const hasSlipImage = images.some((img) =>
    typeof img.label === 'string' && /slip/i.test(img.label)
  );
  const hasSlipcover = Boolean(
    !isVhs &&
      !isLaserDisc &&
      !isDigitalOnly &&
      !boxSetTag &&
      (slipcoverTag || hasSlipImage)
  );
  if (slipcoverTag) reasons.push(`Matched tag '${slipcoverTag}'`);
  if (!slipcoverTag && hasSlipImage) reasons.push("Found 'Slipcover' package photo");

  let caseType: CaseType = 'bluray_keep';
  let confidence: 'high' | 'medium' | 'default' = 'default';

  if (isDigitalOnly) {
    caseType = 'digital_only';
    confidence = 'high';
    reasons.push(`Format '${formats[0]}'`);
  } else if (isLaserDisc) {
    if (gatefoldTag || thickness > 1 || mediaCount > 1) {
      caseType = 'laserdisc_gatefold';
      confidence = gatefoldTag ? 'high' : 'medium';
      reasons.push("Format 'LaserDisc'");
      if (gatefoldTag) reasons.push(`Matched tag '${gatefoldTag}'`);
      else if (thickness > 1) reasons.push(`Thickness ${thickness} units`);
      else reasons.push(`${mediaCount} linked titles`);
    } else {
      caseType = 'laserdisc_single';
      confidence = 'high';
      reasons.push("Format 'LaserDisc'");
    }
  } else if (isVhs) {
    if (clamshellTag) {
      caseType = 'vhs_clamshell';
      confidence = 'high';
      reasons.push("Format 'VHS'", `Matched tag '${clamshellTag}'`);
    } else {
      caseType = 'vhs_slipcase';
      confidence = 'medium';
      reasons.push("Format 'VHS'");
    }
  } else if (boxSetTag) {
    caseType = isDvd && !isBluray && !isUhd ? 'box_set_dvd' : 'box_set_bluray';
    confidence = 'high';
    reasons.push(`Matched tag '${boxSetTag}'`);
    if (formats.length > 0) reasons.push(`Format '${formats[0]}'`);
  } else if (steelbookTag) {
    caseType = isDvd && !isBluray && !isUhd ? 'steelbook_g1' : 'steelbook_g2';
    confidence = 'high';
    reasons.push(`Matched tag '${steelbookTag}'`);
    if (formats.length > 0) reasons.push(`Format '${formats[0]}'`);
  } else if (digipackTag) {
    caseType = 'digipack';
    confidence = 'high';
    reasons.push(`Matched tag '${digipackTag}'`);
  } else if (criterionTag && (isBluray || isUhd || (!isDvd && formats.length > 0))) {
    caseType = 'criterion_clear';
    confidence = 'medium';
    reasons.push(`Matched tag '${criterionTag}'`);
  } else if (thickness >= 2 || mediaCount >= 3) {
    caseType = isDvd && !isBluray && !isUhd ? 'box_set_dvd' : 'box_set_bluray';
    confidence = 'medium';
    if (thickness >= 2) reasons.push(`Thickness ${thickness} units`);
    if (mediaCount >= 3) reasons.push(`${mediaCount} linked titles`);
  } else if (isDvd && !isBluray && !isUhd) {
    if (slimTag || (item.width_mm && item.width_mm <= 9)) {
      caseType = 'dvd_slim';
      confidence = 'medium';
      reasons.push("Format 'DVD'", slimTag ? `Matched tag '${slimTag}'` : `Spine ${item.width_mm}mm`);
    } else {
      caseType = 'dvd_keep';
      confidence = 'medium';
      reasons.push("Format 'DVD'");
    }
  } else if (isUhd) {
    caseType = 'uhd_keep';
    confidence = 'medium';
    reasons.push("Format '4K UHD'");
  } else if (isBluray) {
    if (tagLower.some((t) => t.includes('uk') || t.includes('region b'))) {
      caseType = 'bluray_keep_thick';
      confidence = 'medium';
      reasons.push("Format 'Blu-ray'", 'UK/Region B packaging');
    } else {
      caseType = 'bluray_keep';
      confidence = 'medium';
      reasons.push("Format 'Blu-ray'");
    }
  } else {
    caseType = 'bluray_keep';
    confidence = 'default';
    reasons.push('Default Blu-ray standard case');
  }

  return {
    caseType,
    hasSlipcover: CASE_PRESETS[caseType].supportsSlipcover ? hasSlipcover : false,
    confidence,
    reasons,
    redundantTags,
  };
}

export interface ResolvedDimensionsMm {
  effectiveCaseType: CaseType;
  caseTypeConfirmed: boolean;
  effectiveHasSlipcover: boolean;
  hasSlipcoverConfirmed: boolean;
  widthMm: number;
  heightMm: number;
  depthMm: number;
  baseWidthMm: number;
  baseHeightMm: number;
  baseDepthMm: number;
  hasCustomWidth: boolean;
  hasCustomHeight: boolean;
  hasCustomDepth: boolean;
  recommendation: CaseTypeRecommendation;
}

function positiveOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Resolve effective physical dimensions in millimeters (width = spine, height, depth = cover).
 * Custom per-axis overrides apply independently; untouched axes inherit preset defaults
 * (or thickness_units-scaled width for multi-unit/box-set items) plus optional slipcover offset.
 */
export function resolveItemDimensionsMm(item: CaseInferenceInput): ResolvedDimensionsMm {
  const recommendation = recommendCaseType(item);
  const caseTypeConfirmed = isValidCaseType(item.case_type);
  const effectiveCaseType: CaseType = caseTypeConfirmed
    ? (item.case_type as CaseType)
    : recommendation.caseType;
  const preset = CASE_PRESETS[effectiveCaseType];

  const hasSlipcoverConfirmed = item.has_slipcover !== null && item.has_slipcover !== undefined;
  const rawSlipcover = hasSlipcoverConfirmed
    ? Boolean(item.has_slipcover)
    : recommendation.hasSlipcover;
  const effectiveHasSlipcover = preset.supportsSlipcover ? rawSlipcover : false;

  const thickness = Math.max(1, Number(item.thickness_units) || 1);
  const customWidth = positiveOrNull(item.width_mm);
  const customHeight = positiveOrNull(item.height_mm);
  const customDepth = positiveOrNull(item.depth_mm);

  let defaultWidth = preset.widthMm;
  if (effectiveCaseType === 'box_set_bluray') {
    defaultWidth = Math.max(25, thickness * STANDARD_UNIT_MM);
  } else if (effectiveCaseType === 'box_set_dvd') {
    defaultWidth = Math.max(28, thickness * STANDARD_UNIT_MM);
  } else if (effectiveCaseType === 'digipack' || effectiveCaseType === 'custom_box' || effectiveCaseType === 'laserdisc_gatefold') {
    defaultWidth = thickness > 1 ? Math.max(preset.widthMm, thickness * STANDARD_UNIT_MM) : preset.widthMm;
  } else if (thickness > 1) {
    defaultWidth = thickness * STANDARD_UNIT_MM;
  }

  const baseWidthMm = customWidth ?? defaultWidth;
  const baseHeightMm = customHeight ?? preset.heightMm;
  const baseDepthMm = customDepth ?? preset.depthMm;

  const slipW = effectiveHasSlipcover ? SLIPCOVER_OFFSET_MM.widthMm : 0;
  const slipH = effectiveHasSlipcover ? SLIPCOVER_OFFSET_MM.heightMm : 0;
  const slipD = effectiveHasSlipcover ? SLIPCOVER_OFFSET_MM.depthMm : 0;

  return {
    effectiveCaseType,
    caseTypeConfirmed,
    effectiveHasSlipcover,
    hasSlipcoverConfirmed,
    widthMm: round1(baseWidthMm + slipW),
    heightMm: round1(baseHeightMm + slipH),
    depthMm: round1(baseDepthMm + slipD),
    baseWidthMm: round1(baseWidthMm),
    baseHeightMm: round1(baseHeightMm),
    baseDepthMm: round1(baseDepthMm),
    hasCustomWidth: customWidth !== null,
    hasCustomHeight: customHeight !== null,
    hasCustomDepth: customDepth !== null,
    recommendation,
  };
}

export interface ItemSidePhotos {
  front: string | null;
  back: string | null;
  spine: string | null;
  slipcover: string | null;
  slipcoverBack: string | null;
  slipcoverSpine: string | null;
}

/**
 * Extract front/back/spine/slipcover photo URLs from `custom_images` labels
 * with fallback to `custom_image_url` / first linked media poster for `front`.
 */
export function resolveItemSidePhotos(item: {
  custom_images?: CustomImageEntry[] | string | null;
  custom_image_url?: string | null;
  cover_art_url?: string | null;
  media?: Array<{ cover_art_url?: string | null }> | null;
}): ItemSidePhotos {
  const images = Array.isArray(item.custom_images)
    ? item.custom_images
    : parseCustomImagesFromRow(item.custom_images, item.custom_image_url);

  let front: string | null = null;
  let unlabeledFallback: string | null = null;
  let back: string | null = null;
  let spine: string | null = null;
  let slipcover: string | null = null;
  let slipcoverBack: string | null = null;
  let slipcoverSpine: string | null = null;
  const nonFrontUrls = new Set<string>();

  for (const img of images) {
    if (!img?.url) continue;
    const label = (img.label || '').trim().toLowerCase();
    if (label === 'slipcover spine' || label === 'slip spine') {
      if (!slipcoverSpine) slipcoverSpine = img.url;
      nonFrontUrls.add(img.url);
    } else if (label === 'slipcover back' || label === 'slip back') {
      if (!slipcoverBack) slipcoverBack = img.url;
      nonFrontUrls.add(img.url);
    } else if (label === 'slipcover' || label === 'slip' || label.includes('slipcover')) {
      if (!slipcover) slipcover = img.url;
      nonFrontUrls.add(img.url);
    } else if (label === 'spine' || label.includes('spine')) {
      if (!spine) spine = img.url;
      nonFrontUrls.add(img.url);
    } else if (label === 'back' || label.includes('back')) {
      if (!back) back = img.url;
      nonFrontUrls.add(img.url);
    } else if (
      label === 'inside' ||
      label === 'disc' ||
      label === 'booklet' ||
      label === 'overview'
    ) {
      nonFrontUrls.add(img.url);
    } else if (label === 'front' || label.includes('front') || label === 'cover') {
      if (!front) front = img.url;
    } else if (!label && !unlabeledFallback) {
      unlabeledFallback = img.url;
    }
  }

  if (!front) {
    const legacyCustomUrl =
      item.custom_image_url && !nonFrontUrls.has(item.custom_image_url)
        ? item.custom_image_url
        : null;
    front =
      unlabeledFallback ||
      legacyCustomUrl ||
      item.cover_art_url ||
      item.media?.find((m) => m.cover_art_url)?.cover_art_url ||
      null;
  }

  return {
    front,
    back,
    spine,
    slipcover,
    slipcoverBack,
    slipcoverSpine,
  };
}

export function mmToUnit(mm: number, unit: DimensionUnit): number {
  if (unit === 'cm') return Math.round((mm / 10) * 100) / 100;
  if (unit === 'in') return Math.round((mm / 25.4) * 100) / 100;
  return Math.round(mm * 10) / 10;
}

export function unitToMm(value: number, unit: DimensionUnit): number {
  if (unit === 'cm') return Math.round(value * 10 * 10) / 10;
  if (unit === 'in') return Math.round(value * 25.4 * 10) / 10;
  return Math.round(value * 10) / 10;
}
