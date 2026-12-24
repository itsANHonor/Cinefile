import { db } from '../database';
import { STANDARD_UNIT_MM } from '../constants';
import { parseCustomImagesFromRow } from '../utils/custom-images.util';
import {
  DEFAULT_CASE_GAP_MM,
  isValidCaseType,
  resolveItemDimensionsMm,
  resolveItemSidePhotos,
} from '../utils/case-presets.util';
import { getShelfThumbnailUrl } from './thumbnail.service';

export interface CompactShelfItem {
  placement_id: number;
  shelf_id: number;
  position: number;
  is_pinned: boolean;
  physical_item_id: number;
  name: string;
  sort_name: string | null;
  physical_format: string[];
  edition_notes: string | null;
  case_type: string | null;
  has_slipcover: boolean | null;
  effective_case_type: string;
  effective_has_slipcover: boolean;
  width_mm: number | null;
  height_mm: number | null;
  depth_mm: number | null;
  thickness_units: number;
  effective_width_mm: number;
  effective_height_mm: number;
  effective_depth_mm: number;
  case_color: string | null;
  spine_color: string | null;
  spine_color_accent: string | null;
  spine_display: string | null;
  front_thumb_url: string | null;
  spine_thumb_url: string | null;
  slipcover_thumb_url: string | null;
  primary_media_title: string | null;
  release_year: number | null;
}

/**
 * Fetch first linked cover art + primary title/year per placed item on the given shelf IDs,
 * using chunked `shelf_placements` JOINs so SQLite parameter limits are never exceeded.
 */
export async function loadFirstMediaMetaForShelves(
  shelfIds: number[]
): Promise<Map<number, { cover_art_url: string | null; title: string | null; release_year: number | null }>> {
  const result = new Map<
    number,
    { cover_art_url: string | null; title: string | null; release_year: number | null }
  >();
  if (shelfIds.length === 0) return result;

  const CHUNK = 400;
  for (let i = 0; i < shelfIds.length; i += CHUNK) {
    const slice = shelfIds.slice(i, i + CHUNK);
    const rows = await db('shelf_placements')
      .join('physical_item_media', 'shelf_placements.physical_item_id', 'physical_item_media.physical_item_id')
      .join('media', 'physical_item_media.media_id', 'media.id')
      .whereIn('shelf_placements.shelf_id', slice)
      .select(
        'physical_item_media.physical_item_id',
        'media.cover_art_url',
        'media.title',
        'media.release_date'
      )
      .orderBy('physical_item_media.disc_number', 'asc');

    for (const row of rows) {
      const id = Number(row.physical_item_id);
      if (result.has(id)) continue;
      const yearRaw = row.release_date ? parseInt(String(row.release_date).slice(0, 4), 10) : NaN;
      result.set(id, {
        cover_art_url: row.cover_art_url || null,
        title: row.title || null,
        release_year: Number.isFinite(yearRaw) ? yearRaw : null,
      });
    }
  }
  return result;
}

/**
 * Lightweight library summary (<50KB even at 500 shelves / 10,000 items):
 * returns groups, shelves, item counts, used_units, used_mm, capacity_mm, photo counts.
 */
export async function getLibrarySummary() {
  const library = await db('physical_library').first();
  if (!library) return null;

  const groups = await db('shelf_groups')
    .where('library_id', library.id)
    .orderBy('sort_order', 'asc');
  const groupIds = groups.map((g: any) => g.id);

  const shelves =
    groupIds.length > 0
      ? await db('shelves').whereIn('group_id', groupIds).orderBy('sort_order', 'asc')
      : [];

  // Single indexed aggregation pass for item counts & linear mm per shelf
  const placementRows = await db('shelf_placements')
    .join('physical_items', 'shelf_placements.physical_item_id', 'physical_items.id')
    .where(function () {
      this.where('physical_items.archived', 0).orWhereNull('physical_items.archived');
    })
    .select(
      'shelf_placements.shelf_id',
      'physical_items.physical_format',
      'physical_items.edition_notes',
      'physical_items.thickness_units',
      'physical_items.width_mm',
      'physical_items.height_mm',
      'physical_items.depth_mm',
      'physical_items.case_type',
      'physical_items.has_slipcover',
      'physical_items.custom_images',
      'physical_items.custom_image_url'
    );

  const aggByShelf = new Map<number, { count: number; usedUnits: number; usedMm: number }>();
  for (const row of placementRows) {
    const sid = Number(row.shelf_id);
    const existing = aggByShelf.get(sid) || { count: 0, usedUnits: 0, usedMm: 0 };
    const resolved = resolveItemDimensionsMm(row);
    const gap = existing.count > 0 ? DEFAULT_CASE_GAP_MM : 0;
    existing.count += 1;
    existing.usedUnits += Number(row.thickness_units) || 1;
    existing.usedMm += resolved.widthMm + gap;
    aggByShelf.set(sid, existing);
  }

  const photoCounts =
    groupIds.length > 0
      ? await db('shelf_photos')
          .whereIn('group_id', groupIds)
          .select('group_id')
          .count('id as count')
          .groupBy('group_id')
      : [];
  const photoCountMap = new Map<number, number>();
  for (const row of photoCounts) {
    photoCountMap.set(Number(row.group_id), Number(row.count));
  }

  const shelvesByGroup = new Map<number, any[]>();
  for (const s of shelves) {
    const agg = aggByShelf.get(Number(s.id)) || { count: 0, usedUnits: 0, usedMm: 0 };
    const capacityMm = s.width_mm ?? s.capacity_units * STANDARD_UNIT_MM;
    if (!shelvesByGroup.has(s.group_id)) shelvesByGroup.set(s.group_id, []);
    shelvesByGroup.get(s.group_id)!.push({
      id: s.id,
      group_id: s.group_id,
      name: s.name,
      display_name: s.display_name,
      capacity_units: s.capacity_units,
      width_mm: s.width_mm ?? null,
      width_source: s.width_source ?? 'cases',
      depth_mm: s.depth_mm ?? null,
      height_mm: s.height_mm ?? null,
      sort_order: s.sort_order,
      item_count: agg.count,
      used_units: agg.usedUnits,
      used_mm: Math.round(agg.usedMm * 10) / 10,
      capacity_mm: Math.round(capacityMm * 10) / 10,
    });
  }

  return {
    id: library.id,
    name: library.name,
    display_name: library.display_name,
    default_headroom_units: library.default_headroom_units,
    groups: groups.map((g: any) => ({
      ...g,
      photo_count: photoCountMap.get(Number(g.id)) || 0,
      shelves: shelvesByGroup.get(g.id) || [],
    })),
  };
}

/**
 * Compact 3D shelf hydration for a single shelf group (lazy-loaded on viewport entry).
 */
export async function getLibraryGroupItems(groupId: number): Promise<{
  group_id: number;
  shelves: Record<number, CompactShelfItem[]>;
} | null> {
  const group = await db('shelf_groups').where('id', groupId).first();
  if (!group) return null;

  const shelves = await db('shelves')
    .where('group_id', groupId)
    .orderBy('sort_order', 'asc');
  const shelfIds = shelves.map((s: any) => Number(s.id));
  const result: Record<number, CompactShelfItem[]> = {};
  for (const sid of shelfIds) result[sid] = [];
  if (shelfIds.length === 0) return { group_id: groupId, shelves: result };

  const placements = await db('shelf_placements')
    .join('physical_items', 'shelf_placements.physical_item_id', 'physical_items.id')
    .whereIn('shelf_placements.shelf_id', shelfIds)
    .where(function () {
      this.where('physical_items.archived', 0).orWhereNull('physical_items.archived');
    })
    .select(
      'shelf_placements.id as placement_id',
      'shelf_placements.shelf_id',
      'shelf_placements.position',
      'shelf_placements.is_pinned',
      'physical_items.id as physical_item_id',
      'physical_items.name',
      'physical_items.sort_name',
      'physical_items.physical_format',
      'physical_items.edition_notes',
      'physical_items.case_type',
      'physical_items.has_slipcover',
      'physical_items.width_mm',
      'physical_items.height_mm',
      'physical_items.depth_mm',
      'physical_items.thickness_units',
      'physical_items.case_color',
      'physical_items.spine_color',
      'physical_items.spine_color_accent',
      'physical_items.spine_display',
      'physical_items.custom_images',
      'physical_items.custom_image_url'
    )
    .orderBy('shelf_placements.position', 'asc');

  const mediaMeta = await loadFirstMediaMetaForShelves(shelfIds);

  for (const p of placements) {
    const parsedFormat = p.physical_format
      ? typeof p.physical_format === 'string'
        ? JSON.parse(p.physical_format)
        : p.physical_format
      : [];
    const parsedImages = parseCustomImagesFromRow(p.custom_images, p.custom_image_url);
    const meta = mediaMeta.get(Number(p.physical_item_id));
    const resolved = resolveItemDimensionsMm({
      physical_format: parsedFormat,
      edition_notes: p.edition_notes,
      thickness_units: p.thickness_units,
      width_mm: p.width_mm,
      height_mm: p.height_mm,
      depth_mm: p.depth_mm,
      case_type: p.case_type,
      has_slipcover: p.has_slipcover,
      custom_images: parsedImages,
      custom_image_url: p.custom_image_url,
    });
    const sides = resolveItemSidePhotos({
      custom_images: parsedImages,
      custom_image_url: p.custom_image_url,
      cover_art_url: meta?.cover_art_url || null,
    });

    const sid = Number(p.shelf_id);
    if (!result[sid]) result[sid] = [];
    result[sid].push({
      placement_id: Number(p.placement_id),
      shelf_id: sid,
      position: Number(p.position),
      is_pinned: Boolean(p.is_pinned),
      physical_item_id: Number(p.physical_item_id),
      name: p.name,
      sort_name: p.sort_name || null,
      physical_format: parsedFormat,
      edition_notes: p.edition_notes || null,
      case_type: isValidCaseType(p.case_type) ? p.case_type : null,
      has_slipcover:
        p.has_slipcover === null || p.has_slipcover === undefined
          ? null
          : Boolean(p.has_slipcover),
      effective_case_type: resolved.effectiveCaseType,
      effective_has_slipcover: resolved.effectiveHasSlipcover,
      width_mm: p.width_mm ?? null,
      height_mm: p.height_mm ?? null,
      depth_mm: p.depth_mm ?? null,
      thickness_units: p.thickness_units || 1,
      effective_width_mm: resolved.widthMm,
      effective_height_mm: resolved.heightMm,
      effective_depth_mm: resolved.depthMm,
      case_color: p.case_color || null,
      spine_color: p.spine_color || null,
      spine_color_accent: p.spine_color_accent || null,
      spine_display: p.spine_display || null,
      front_thumb_url: getShelfThumbnailUrl(sides.front),
      spine_thumb_url: getShelfThumbnailUrl(sides.spine),
      slipcover_thumb_url: getShelfThumbnailUrl(sides.slipcover),
      primary_media_title: meta?.title || null,
      release_year: meta?.release_year ?? null,
    });
  }

  return { group_id: groupId, shelves: result };
}
