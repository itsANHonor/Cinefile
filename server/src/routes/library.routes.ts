import { Router, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { db } from '../database';
import { authMiddleware } from '../middleware/auth.middleware';
import { upload } from '../middleware/upload.middleware';
import { STANDARD_UNIT_MM } from '../constants';
import { parseCustomImagesFromRow } from '../utils/custom-images.util';
import {
  DEFAULT_CASE_GAP_MM,
  isValidCaseType,
  resolveItemDimensionsMm,
} from '../utils/case-presets.util';
import {
  getLibraryGroupItems,
  getLibrarySummary,
  loadFirstMediaMetaForShelves,
} from '../services/library-hydration.service';
import { deleteThumbnailsForFile } from '../services/thumbnail.service';
import {
  commitLayout,
  commitShelvingPlan,
  evaluateOrganization,
  getOrganization,
  loadBlocks,
  loadEnginePlacements,
  planShelving,
  saveOrganization,
} from '../services/shelf-organizer.service';
import {
  recordShelfGroupAddedEvent,
  recordShelfPhotoAddedEvent,
  recordShelfReorganizedEvent,
  recordShelfResizedEvent,
  recordShelvesAddedEvents,
  removeEventsForShelf,
  removeEventsForShelfGroup,
  removeEventsForShelfPhoto,
} from '../services/collection-events.service';

const router = Router();

const UPLOAD_DIR = process.env.UPLOAD_DIR || './uploads';

// =============================================
// Helper: Build a full library response with nested groups, shelves, placements
// =============================================
async function getFullLibrary() {
  const library = await db('physical_library').first();
  if (!library) {
    return null;
  }

  const groups = await db('shelf_groups')
    .where('library_id', library.id)
    .orderBy('sort_order', 'asc');

  const groupIds = groups.map((g: any) => g.id);

  const shelves = groupIds.length > 0
    ? await db('shelves')
        .whereIn('group_id', groupIds)
        .orderBy('sort_order', 'asc')
    : [];

  const shelfIds = shelves.map((s: any) => s.id);

  const placements = shelfIds.length > 0
    ? await db('shelf_placements')
        .join('physical_items', 'shelf_placements.physical_item_id', 'physical_items.id')
        .whereIn('shelf_placements.shelf_id', shelfIds)
        .where(function () {
          this.where('physical_items.archived', 0).orWhereNull('physical_items.archived');
        })
        .select(
          'shelf_placements.*',
          'physical_items.name as physical_item_name',
          'physical_items.sort_name as physical_item_sort_name',
          'physical_items.thickness_units as physical_item_thickness_units',
          'physical_items.width_mm as physical_item_width_mm',
          'physical_items.height_mm as physical_item_height_mm',
          'physical_items.depth_mm as physical_item_depth_mm',
          'physical_items.case_type as physical_item_case_type',
          'physical_items.has_slipcover as physical_item_has_slipcover',
          'physical_items.edition_notes as physical_item_edition_notes',
          'physical_items.custom_image_url as physical_item_custom_image_url',
          'physical_items.custom_images as physical_item_custom_images',
          'physical_items.physical_format as physical_item_physical_format',
          'physical_items.spine_color as physical_item_spine_color',
          'physical_items.spine_color_accent as physical_item_spine_color_accent',
          'physical_items.case_color as physical_item_case_color',
          'physical_items.spine_display as physical_item_spine_display'
        )
        .orderBy('shelf_placements.position', 'asc')
    : [];

  // Fetch cover art per placed item via chunked shelf_placements JOIN (SQLite parameter-limit safe)
  const mediaMetaMap = await loadFirstMediaMetaForShelves(shelfIds);
  const coverMap = new Map<number, string>();
  mediaMetaMap.forEach((meta, itemId) => {
    if (meta.cover_art_url) coverMap.set(itemId, meta.cover_art_url);
  });

  // Build placement map by shelf_id
  const placementsByShelf = new Map<number, any[]>();
  placements.forEach((p: any) => {
    if (!placementsByShelf.has(p.shelf_id)) {
      placementsByShelf.set(p.shelf_id, []);
    }
    const parsedCustomImages = parseCustomImagesFromRow(
      p.physical_item_custom_images,
      p.physical_item_custom_image_url
    );
    const parsedFormat = p.physical_item_physical_format
      ? (typeof p.physical_item_physical_format === 'string'
          ? JSON.parse(p.physical_item_physical_format)
          : p.physical_item_physical_format)
      : [];
    const resolvedDims = resolveItemDimensionsMm({
      physical_format: parsedFormat,
      edition_notes: p.physical_item_edition_notes,
      thickness_units: p.physical_item_thickness_units,
      width_mm: p.physical_item_width_mm,
      height_mm: p.physical_item_height_mm,
      depth_mm: p.physical_item_depth_mm,
      case_type: p.physical_item_case_type,
      has_slipcover: p.physical_item_has_slipcover,
      custom_images: parsedCustomImages,
      custom_image_url: p.physical_item_custom_image_url,
    });
    placementsByShelf.get(p.shelf_id)!.push({
      id: p.id,
      shelf_id: p.shelf_id,
      physical_item_id: p.physical_item_id,
      position: p.position,
      is_pinned: Boolean(p.is_pinned),
      created_at: p.created_at,
      updated_at: p.updated_at,
      physical_item: {
        id: p.physical_item_id,
        name: p.physical_item_name,
        sort_name: p.physical_item_sort_name,
        edition_notes: p.physical_item_edition_notes || null,
        thickness_units: p.physical_item_thickness_units || 1,
        width_mm: p.physical_item_width_mm ?? null,
        height_mm: p.physical_item_height_mm ?? null,
        depth_mm: p.physical_item_depth_mm ?? null,
        case_type: isValidCaseType(p.physical_item_case_type) ? p.physical_item_case_type : null,
        has_slipcover:
          p.physical_item_has_slipcover === null || p.physical_item_has_slipcover === undefined
            ? null
            : Boolean(p.physical_item_has_slipcover),
        effective_case_type: resolvedDims.effectiveCaseType,
        effective_has_slipcover: resolvedDims.effectiveHasSlipcover,
        effective_width_mm: resolvedDims.widthMm,
        effective_height_mm: resolvedDims.heightMm,
        effective_depth_mm: resolvedDims.depthMm,
        custom_image_url: p.physical_item_custom_image_url,
        custom_images: parsedCustomImages,
        physical_format: parsedFormat,
        cover_art_url: coverMap.get(p.physical_item_id) || null,
        spine_color: p.physical_item_spine_color || null,
        spine_color_accent: p.physical_item_spine_color_accent || null,
        case_color: p.physical_item_case_color || null,
        spine_display: p.physical_item_spine_display || null,
      },
    });
  });

  // Build shelf map by group_id
  const shelvesByGroup = new Map<number, any[]>();
  shelves.forEach((s: any) => {
    if (!shelvesByGroup.has(s.group_id)) {
      shelvesByGroup.set(s.group_id, []);
    }
    const shelfPlacements = placementsByShelf.get(s.id) || [];
    const used_units = shelfPlacements.reduce(
      (sum: number, p: any) => sum + (p.physical_item?.thickness_units || 1),
      0
    );
    const used_mm =
      Math.round(
        shelfPlacements.reduce(
          (sum: number, p: any, idx: number) =>
            sum +
            (p.physical_item?.effective_width_mm ?? (p.physical_item?.thickness_units || 1) * STANDARD_UNIT_MM) +
            (idx > 0 ? DEFAULT_CASE_GAP_MM : 0),
          0
        ) * 10
      ) / 10;
    const capacity_mm = s.width_mm ?? s.capacity_units * STANDARD_UNIT_MM;
    shelvesByGroup.get(s.group_id)!.push({
      ...s,
      placements: shelfPlacements,
      used_units,
      used_mm,
      capacity_mm,
    });
  });

  // Photo counts per group for gallery badges
  const photoCounts = groupIds.length > 0
    ? await db('shelf_photos')
        .whereIn('group_id', groupIds)
        .select('group_id')
        .count('id as count')
        .groupBy('group_id')
    : [];
  const photoCountMap = new Map<number, number>();
  photoCounts.forEach((row: any) => {
    photoCountMap.set(row.group_id, Number(row.count));
  });

  return {
    ...library,
    groups: groups.map((g: any) => ({
      ...g,
      photo_count: photoCountMap.get(g.id) || 0,
      shelves: shelvesByGroup.get(g.id) || [],
    })),
  };
}

// =============================================
// GET /api/library - Get the full library tree
// =============================================
router.get('/', async (_req: Request, res: Response) => {
  try {
    const library = await getFullLibrary();
    if (!library) {
      return res.status(404).json({ error: 'Physical library not found' });
    }
    res.json(library);
  } catch (error) {
    console.error('Error fetching library:', error);
    res.status(500).json({ error: 'Failed to fetch library' });
  }
});

// =============================================
// PUT /api/library - Update library settings (protected)
// =============================================
router.put('/', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { name, display_name } = req.body;
    const library = await db('physical_library').first();
    if (!library) {
      return res.status(404).json({ error: 'Physical library not found' });
    }

    const updateData: any = {};
    if (name !== undefined) updateData.name = name;
    if (display_name !== undefined) updateData.display_name = display_name;

    await db('physical_library').where('id', library.id).update(updateData);

    const updated = await getFullLibrary();
    res.json(updated);
  } catch (error) {
    console.error('Error updating library:', error);
    res.status(500).json({ error: 'Failed to update library' });
  }
});

// =============================================
// Shelf Groups
// =============================================

// GET /api/library/summary - Lightweight summary for scalable 3D shelf loading
router.get('/summary', async (_req: Request, res: Response) => {
  try {
    const summary = await getLibrarySummary();
    if (!summary) {
      return res.status(404).json({ error: 'Physical library not found' });
    }
    res.json(summary);
  } catch (error) {
    console.error('Error fetching library summary:', error);
    res.status(500).json({ error: 'Failed to fetch library summary' });
  }
});

// GET /api/library/groups/:groupId - Compact 3D shelf items for a single group
router.get('/groups/:groupId', async (req: Request, res: Response) => {
  try {
    const groupId = Number(req.params.groupId);
    if (!Number.isInteger(groupId) || groupId <= 0) {
      return res.status(400).json({ error: 'Invalid groupId' });
    }
    const data = await getLibraryGroupItems(groupId);
    if (!data) {
      return res.status(404).json({ error: 'Shelf group not found' });
    }
    res.json(data);
  } catch (error) {
    console.error('Error fetching library group items:', error);
    res.status(500).json({ error: 'Failed to fetch library group items' });
  }
});

// GET /api/library/groups
router.get('/groups', async (_req: Request, res: Response) => {
  try {
    const library = await db('physical_library').first();
    if (!library) {
      return res.status(404).json({ error: 'Physical library not found' });
    }
    const groups = await db('shelf_groups')
      .where('library_id', library.id)
      .orderBy('sort_order', 'asc');
    res.json(groups);
  } catch (error) {
    console.error('Error fetching shelf groups:', error);
    res.status(500).json({ error: 'Failed to fetch shelf groups' });
  }
});

// POST /api/library/groups (protected)
router.post('/groups', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { name, display_name } = req.body;
    if (!name || !display_name) {
      return res.status(400).json({ error: 'name and display_name are required' });
    }

    const library = await db('physical_library').first();
    if (!library) {
      return res.status(404).json({ error: 'Physical library not found' });
    }

    // Get next sort_order
    const maxOrder = await db('shelf_groups')
      .where('library_id', library.id)
      .max('sort_order as max')
      .first();
    const nextOrder = (maxOrder?.max ?? -1) + 1;

    const [id] = await db('shelf_groups').insert({
      library_id: library.id,
      name,
      display_name,
      sort_order: nextOrder,
    });

    const group = await db('shelf_groups').where('id', id).first();
    await recordShelfGroupAddedEvent({
      groupId: Number(id),
      displayName: group.display_name,
    });
    res.status(201).json({ ...group, shelves: [] });
  } catch (error) {
    console.error('Error creating shelf group:', error);
    res.status(500).json({ error: 'Failed to create shelf group' });
  }
});

// PUT /api/library/groups/reorder (protected) — must be registered before /groups/:id
router.put('/groups/reorder', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { order } = req.body; // Array of { id, sort_order }
    if (!Array.isArray(order)) {
      return res.status(400).json({ error: 'order must be an array of { id, sort_order }' });
    }

    await db.transaction(async (trx) => {
      for (const item of order) {
        await trx('shelf_groups').where('id', item.id).update({ sort_order: item.sort_order });
      }
    });

    res.json({ message: 'Groups reordered successfully' });
  } catch (error) {
    console.error('Error reordering groups:', error);
    res.status(500).json({ error: 'Failed to reorder groups' });
  }
});

// PUT /api/library/groups/:id (protected)
router.put('/groups/:id', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { name, display_name, sort_order } = req.body;

    const existing = await db('shelf_groups').where('id', id).first();
    if (!existing) {
      return res.status(404).json({ error: 'Shelf group not found' });
    }

    const updateData: any = {};
    if (name !== undefined) updateData.name = name;
    if (display_name !== undefined) updateData.display_name = display_name;
    if (sort_order !== undefined) updateData.sort_order = sort_order;

    await db('shelf_groups').where('id', id).update(updateData);

    const updated = await db('shelf_groups').where('id', id).first();
    res.json(updated);
  } catch (error) {
    console.error('Error updating shelf group:', error);
    res.status(500).json({ error: 'Failed to update shelf group' });
  }
});

// DELETE /api/library/groups/:id (protected)
router.delete('/groups/:id', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    const existing = await db('shelf_groups').where('id', id).first();
    if (!existing) {
      return res.status(404).json({ error: 'Shelf group not found' });
    }

    await removeEventsForShelfGroup(Number(id));
    // CASCADE will delete shelves and their placements
    await db('shelf_groups').where('id', id).delete();
    res.json({ message: 'Shelf group deleted successfully' });
  } catch (error) {
    console.error('Error deleting shelf group:', error);
    res.status(500).json({ error: 'Failed to delete shelf group' });
  }
});

// =============================================
// Shelves
// =============================================

// GET /api/library/groups/:groupId/shelves
router.get('/groups/:groupId/shelves', async (req: Request, res: Response) => {
  try {
    const { groupId } = req.params;
    const shelves = await db('shelves')
      .where('group_id', groupId)
      .orderBy('sort_order', 'asc');
    res.json(shelves);
  } catch (error) {
    console.error('Error fetching shelves:', error);
    res.status(500).json({ error: 'Failed to fetch shelves' });
  }
});

function normalizeWidthSource(raw: unknown, hasCustomWidth: boolean): 'cases' | 'manual' {
  if (raw === 'cases' || raw === 'manual') return raw;
  return hasCustomWidth ? 'manual' : 'cases';
}

// POST /api/library/groups/:groupId/shelves (protected)
router.post('/groups/:groupId/shelves', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { groupId } = req.params;
    const { name, display_name, capacity_units, width_mm, width_source, depth_mm, height_mm } = req.body;

    if (!name || !display_name) {
      return res.status(400).json({ error: 'name and display_name are required' });
    }

    const group = await db('shelf_groups').where('id', groupId).first();
    if (!group) {
      return res.status(404).json({ error: 'Shelf group not found' });
    }

    const capacityUnits = Math.max(1, parseInt(capacity_units) || 10);
    const parsedWidthMm = width_mm !== undefined && width_mm !== null ? Number(width_mm) : undefined;
    const hasCustomWidth =
      parsedWidthMm !== undefined && Number.isFinite(parsedWidthMm) && parsedWidthMm > 0;
    const computedWidthMm = hasCustomWidth ? parsedWidthMm! : capacityUnits * STANDARD_UNIT_MM;

    // Get next sort_order
    const maxOrder = await db('shelves')
      .where('group_id', groupId)
      .max('sort_order as max')
      .first();
    const nextOrder = (maxOrder?.max ?? -1) + 1;

    const [id] = await db('shelves').insert({
      group_id: parseInt(groupId),
      name,
      display_name,
      capacity_units: capacityUnits,
      width_mm: computedWidthMm,
      width_source: normalizeWidthSource(width_source, hasCustomWidth),
      depth_mm: depth_mm || null,
      height_mm: height_mm !== undefined && height_mm !== null && Number(height_mm) > 0 ? Number(height_mm) : null,
      sort_order: nextOrder,
    });

    const shelf = await db('shelves').where('id', id).first();
    await recordShelvesAddedEvents([
      {
        shelfId: Number(id),
        groupId: parseInt(groupId, 10),
        groupName: group.display_name,
        shelfName: shelf.display_name,
        capacityUnits,
        widthMm: computedWidthMm,
      },
    ]);
    res.status(201).json({ ...shelf, placements: [], used_units: 0, used_mm: 0, capacity_mm: computedWidthMm });
  } catch (error) {
    console.error('Error creating shelf:', error);
    res.status(500).json({ error: 'Failed to create shelf' });
  }
});

// POST /api/library/groups/:groupId/shelves/bulk (protected)
router.post('/groups/:groupId/shelves/bulk', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { groupId } = req.params;
    const { count, capacity_units, width_mm, width_source, depth_mm, height_mm } = req.body;

    const shelfCount = parseInt(count);
    if (!Number.isInteger(shelfCount) || shelfCount < 1 || shelfCount > 50) {
      return res.status(400).json({ error: 'count must be an integer between 1 and 50' });
    }

    const group = await db('shelf_groups').where('id', groupId).first();
    if (!group) {
      return res.status(404).json({ error: 'Shelf group not found' });
    }

    const capacityUnits = Math.max(1, parseInt(capacity_units) || 10);
    const parsedWidthMm = width_mm !== undefined && width_mm !== null ? Number(width_mm) : undefined;
    const hasCustomWidth =
      parsedWidthMm !== undefined && Number.isFinite(parsedWidthMm) && parsedWidthMm > 0;
    const computedWidthMm = hasCustomWidth ? parsedWidthMm! : capacityUnits * STANDARD_UNIT_MM;
    const widthSource = normalizeWidthSource(width_source, hasCustomWidth);

    const existingShelves = await db('shelves')
      .where('group_id', groupId)
      .orderBy('sort_order', 'asc');

    const existingDisplayNames = new Set(
      existingShelves.map((s: any) => String(s.display_name).toLowerCase())
    );
    const maxOrder = existingShelves.reduce(
      (max: number, s: any) => Math.max(max, s.sort_order ?? 0),
      -1
    );

    const createdShelves = await db.transaction(async (trx) => {
      const inserted: any[] = [];
      let nextShelfNumber = existingShelves.length + 1;
      let nextSortOrder = maxOrder + 1;

      for (let i = 0; i < shelfCount; i++) {
        let displayName = `${group.display_name} - Shelf ${nextShelfNumber}`;
        while (existingDisplayNames.has(displayName.toLowerCase())) {
          nextShelfNumber++;
          displayName = `${group.display_name} - Shelf ${nextShelfNumber}`;
        }
        existingDisplayNames.add(displayName.toLowerCase());
        const slugName = displayName.toLowerCase().replace(/\s+/g, '_');

        const [id] = await trx('shelves').insert({
          group_id: parseInt(groupId),
          name: slugName,
          display_name: displayName,
          capacity_units: capacityUnits,
          width_mm: computedWidthMm,
          width_source: widthSource,
          depth_mm: depth_mm || null,
          height_mm: height_mm !== undefined && height_mm !== null && Number(height_mm) > 0 ? Number(height_mm) : null,
          sort_order: nextSortOrder,
        });

        const shelf = await trx('shelves').where('id', id).first();
        inserted.push({ ...shelf, placements: [], used_units: 0, used_mm: 0, capacity_mm: computedWidthMm });
        nextShelfNumber++;
        nextSortOrder++;
      }

      return inserted;
    });

    await recordShelvesAddedEvents(
      createdShelves.map((s: any) => ({
        shelfId: Number(s.id),
        groupId: parseInt(groupId, 10),
        groupName: group.display_name,
        shelfName: s.display_name,
        capacityUnits: s.capacity_units,
        widthMm: s.width_mm ?? null,
      }))
    );

    res.status(201).json(createdShelves);
  } catch (error) {
    console.error('Error bulk creating shelves:', error);
    res.status(500).json({ error: 'Failed to bulk create shelves' });
  }
});

// PUT /api/library/shelves/reorder (protected) — must be registered before /shelves/:id
router.put('/shelves/reorder', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { order } = req.body; // Array of { id, sort_order, group_id? }
    if (!Array.isArray(order)) {
      return res.status(400).json({ error: 'order must be an array of { id, sort_order }' });
    }

    await db.transaction(async (trx) => {
      for (const item of order) {
        const updateData: any = { sort_order: item.sort_order };
        if (item.group_id !== undefined) {
          updateData.group_id = item.group_id;
        }
        await trx('shelves').where('id', item.id).update(updateData);
      }
    });

    res.json({ message: 'Shelves reordered successfully' });
  } catch (error) {
    console.error('Error reordering shelves:', error);
    res.status(500).json({ error: 'Failed to reorder shelves' });
  }
});

// PUT /api/library/shelves/:id (protected)
router.put('/shelves/:id', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { name, display_name, capacity_units, width_mm, width_source, depth_mm, height_mm, sort_order } = req.body;

    const existing = await db('shelves').where('id', id).first();
    if (!existing) {
      return res.status(404).json({ error: 'Shelf not found' });
    }

    const updateData: any = {};
    if (name !== undefined) updateData.name = name;
    if (display_name !== undefined) updateData.display_name = display_name;
    if (capacity_units !== undefined) {
      updateData.capacity_units = capacity_units;
      // Auto-update width_mm unless explicitly provided
      if (width_mm === undefined) {
        updateData.width_mm = capacity_units * STANDARD_UNIT_MM;
      }
    }
    if (width_mm !== undefined) updateData.width_mm = width_mm;
    if (width_source === 'cases' || width_source === 'manual') {
      updateData.width_source = width_source;
    }
    if (depth_mm !== undefined) updateData.depth_mm = depth_mm;
    if (height_mm !== undefined) {
      updateData.height_mm =
        height_mm !== null && Number(height_mm) > 0 ? Number(height_mm) : null;
    }
    if (sort_order !== undefined) updateData.sort_order = sort_order;

    await db('shelves').where('id', id).update(updateData);

    const updated = await db('shelves').where('id', id).first();
    if (
      capacity_units !== undefined &&
      Number(updated.capacity_units) !== Number(existing.capacity_units)
    ) {
      const parentGroup = await db('shelf_groups').where('id', updated.group_id).first();
      await recordShelfResizedEvent({
        shelfId: Number(id),
        groupId: Number(updated.group_id),
        groupName: parentGroup?.display_name || 'Shelf Group',
        shelfName: updated.display_name,
        previousCapacityUnits: Number(existing.capacity_units),
        newCapacityUnits: Number(updated.capacity_units),
        widthMm: updated.width_mm ?? null,
      });
    }
    res.json(updated);
  } catch (error) {
    console.error('Error updating shelf:', error);
    res.status(500).json({ error: 'Failed to update shelf' });
  }
});

// DELETE /api/library/shelves/:id (protected)
router.delete('/shelves/:id', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    const existing = await db('shelves').where('id', id).first();
    if (!existing) {
      return res.status(404).json({ error: 'Shelf not found' });
    }

    await removeEventsForShelf(Number(id));
    // CASCADE will delete placements (items become unassigned)
    await db('shelves').where('id', id).delete();
    res.json({ message: 'Shelf deleted successfully' });
  } catch (error) {
    console.error('Error deleting shelf:', error);
    res.status(500).json({ error: 'Failed to delete shelf' });
  }
});

// =============================================
// Shelf Placements
// =============================================

// GET /api/library/unassigned - Get items not on any shelf (protected)
router.get('/unassigned', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { search } = req.query;

    let query = db('physical_items')
      .leftJoin('shelf_placements', 'physical_items.id', 'shelf_placements.physical_item_id')
      .whereNull('shelf_placements.id')
      .where(function () {
        this.where('physical_items.archived', 0).orWhereNull('physical_items.archived');
      })
      .select('physical_items.*');

    if (search && typeof search === 'string' && search.trim() !== '') {
      const searchTerm = `%${search.trim()}%`;
      query = query.where(function () {
        this.where('physical_items.name', 'like', searchTerm)
          .orWhereRaw(`EXISTS (
            SELECT 1 FROM physical_item_media
            JOIN media ON physical_item_media.media_id = media.id
            WHERE physical_item_media.physical_item_id = physical_items.id
            AND media.title LIKE ?
          )`, [searchTerm]);
      });
    }

    query = query.orderBy('physical_items.name', 'asc');

    const items = await query;

    // Fetch cover art for each unassigned item
    const itemIds = items.map((i: any) => i.id);
    const itemCovers = itemIds.length > 0
      ? await db('physical_item_media')
          .join('media', 'physical_item_media.media_id', 'media.id')
          .whereIn('physical_item_media.physical_item_id', itemIds)
          .select('physical_item_media.physical_item_id', 'media.cover_art_url', 'media.title')
          .orderBy('physical_item_media.disc_number', 'asc')
      : [];

    const coverMap = new Map<number, string>();
    itemCovers.forEach((ic: any) => {
      if (!coverMap.has(ic.physical_item_id) && ic.cover_art_url) {
        coverMap.set(ic.physical_item_id, ic.cover_art_url);
      }
    });

    const result = items.map((item: any) => ({
      ...item,
      physical_format: item.physical_format
        ? (typeof item.physical_format === 'string' ? JSON.parse(item.physical_format) : item.physical_format)
        : [],
      thickness_units: item.thickness_units || 1,
      cover_art_url: coverMap.get(item.id) || null,
      spine_color: item.spine_color || null,
      spine_color_accent: item.spine_color_accent || null,
      custom_images: parseCustomImagesFromRow(item.custom_images, item.custom_image_url),
    }));

    res.json(result);
  } catch (error) {
    console.error('Error fetching unassigned items:', error);
    res.status(500).json({ error: 'Failed to fetch unassigned items' });
  }
});

// POST /api/library/shelves/:shelfId/items (protected) - Place item on shelf
router.post('/shelves/:shelfId/items', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { shelfId } = req.params;
    const { physical_item_id, position } = req.body;

    if (!physical_item_id) {
      return res.status(400).json({ error: 'physical_item_id is required' });
    }

    const shelf = await db('shelves').where('id', shelfId).first();
    if (!shelf) {
      return res.status(404).json({ error: 'Shelf not found' });
    }

    const item = await db('physical_items').where('id', physical_item_id).first();
    if (!item) {
      return res.status(404).json({ error: 'Physical item not found' });
    }
    if (item.archived) {
      return res.status(400).json({ error: 'Cannot place an archived item on a shelf' });
    }

    // Check if item is already placed somewhere
    const existingPlacement = await db('shelf_placements')
      .where('physical_item_id', physical_item_id)
      .first();

    if (existingPlacement) {
      // Move it: delete old placement
      await db('shelf_placements').where('id', existingPlacement.id).delete();
    }

    // Determine position
    let pos = position;
    if (pos === undefined || pos === null) {
      const maxPos = await db('shelf_placements')
        .where('shelf_id', shelfId)
        .max('position as max')
        .first();
      pos = (maxPos?.max ?? -1) + 1;
    }

    const [id] = await db('shelf_placements').insert({
      shelf_id: parseInt(shelfId),
      physical_item_id,
      position: pos,
    });

    const placement = await db('shelf_placements').where('id', id).first();
    res.status(201).json(placement);
  } catch (error) {
    console.error('Error placing item on shelf:', error);
    res.status(500).json({ error: 'Failed to place item on shelf' });
  }
});

// PUT /api/library/shelves/:shelfId/items/reorder (protected)
router.put('/shelves/:shelfId/items/reorder', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { shelfId } = req.params;
    const { order } = req.body; // Array of { physical_item_id, position }

    if (!Array.isArray(order)) {
      return res.status(400).json({ error: 'order must be an array of { physical_item_id, position }' });
    }

    await db.transaction(async (trx) => {
      for (const item of order) {
        await trx('shelf_placements')
          .where({ shelf_id: shelfId, physical_item_id: item.physical_item_id })
          .update({ position: item.position });
      }
    });

    res.json({ message: 'Items reordered successfully' });
  } catch (error) {
    console.error('Error reordering shelf items:', error);
    res.status(500).json({ error: 'Failed to reorder shelf items' });
  }
});

// DELETE /api/library/placements/:id (protected) - Unassign item from shelf
router.delete('/placements/:id', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    const existing = await db('shelf_placements').where('id', id).first();
    if (!existing) {
      return res.status(404).json({ error: 'Placement not found' });
    }

    await db('shelf_placements').where('id', id).delete();
    res.json({ message: 'Item removed from shelf successfully' });
  } catch (error) {
    console.error('Error removing placement:', error);
    res.status(500).json({ error: 'Failed to remove placement' });
  }
});

// =============================================
// Apply Sort - Generate suggested arrangement
// =============================================
router.post('/apply-sort', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { sort_by = 'title', sort_order = 'asc' } = req.body;

    // Get all physical items in the requested sort order
    let query = db('physical_items')
      .where(function () {
        this.where('physical_items.archived', 0).orWhereNull('physical_items.archived');
      })
      .select('physical_items.*');

    const sortDirection = sort_order === 'asc' ? 'asc' : 'desc';

    if (sort_by === 'title') {
      query = query.orderByRaw('COALESCE(physical_items.sort_name, physical_items.name) ' + sortDirection);
    } else if (sort_by === 'release_date') {
      query = query.orderByRaw(`(
        SELECT MIN(media.release_date)
        FROM physical_item_media
        JOIN media ON physical_item_media.media_id = media.id
        WHERE physical_item_media.physical_item_id = physical_items.id
      ) ${sortDirection.toUpperCase()} NULLS LAST`);
    } else {
      query = query.orderBy('physical_items.created_at', sortDirection);
    }

    const items = await query;

    // Get all shelves in order (by group sort_order, then shelf sort_order)
    const shelves = await db('shelves')
      .join('shelf_groups', 'shelves.group_id', 'shelf_groups.id')
      .select('shelves.*', 'shelf_groups.display_name as group_display_name')
      .orderBy('shelf_groups.sort_order', 'asc')
      .orderBy('shelves.sort_order', 'asc');

    // Distribute items across shelves
    const preview: any[] = [];
    const unplaceable: any[] = [];
    let currentShelfIdx = 0;
    let currentShelfUsed = 0;

    // Initialize shelf previews
    for (const shelf of shelves) {
      preview.push({
        shelf_id: shelf.id,
        shelf_display_name: shelf.display_name,
        group_display_name: shelf.group_display_name,
        items: [],
        used_units: 0,
        capacity_units: shelf.capacity_units,
        overflow: false,
      });
    }

    for (const item of items) {
      const thickness = item.thickness_units || 1;
      let placed = false;

      // Try to place in current shelf, then subsequent shelves
      for (let i = currentShelfIdx; i < shelves.length; i++) {
        const shelf = shelves[i];
        const shelfPreview = preview[i];

        if (shelfPreview.used_units + thickness <= shelf.capacity_units) {
          shelfPreview.items.push({
            physical_item_id: item.id,
            physical_item_name: item.name,
            position: shelfPreview.items.length,
            thickness_units: thickness,
          });
          shelfPreview.used_units += thickness;
          currentShelfIdx = i;
          currentShelfUsed = shelfPreview.used_units;
          placed = true;
          break;
        }
      }

      if (!placed) {
        unplaceable.push({
          physical_item_id: item.id,
          physical_item_name: item.name,
          thickness_units: thickness,
        });
      }
    }

    // Mark overflow shelves
    preview.forEach((shelfPreview: any) => {
      shelfPreview.overflow = shelfPreview.used_units > shelfPreview.capacity_units;
    });

    res.json({ placements: preview, unplaceable });
  } catch (error) {
    console.error('Error generating sort preview:', error);
    res.status(500).json({ error: 'Failed to generate sort preview' });
  }
});

// POST /api/library/apply-sort/confirm (protected) - Actually apply the sort
router.post('/apply-sort/confirm', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { placements } = req.body;
    // placements: Array of { shelf_id, items: Array of { physical_item_id, position } }

    if (!Array.isArray(placements)) {
      return res.status(400).json({ error: 'placements must be an array' });
    }

    await db.transaction(async (trx) => {
      // Clear all existing placements
      await trx('shelf_placements').delete();

      // Insert new placements
      for (const shelf of placements) {
        for (const item of shelf.items) {
          await trx('shelf_placements').insert({
            shelf_id: shelf.shelf_id,
            physical_item_id: item.physical_item_id,
            position: item.position,
          });
        }
      }
    });

    const totalSortedItems = placements.reduce(
      (sum: number, s: any) => sum + (Array.isArray(s.items) ? s.items.length : 0),
      0
    );
    const activeShelfCount = placements.filter(
      (s: any) => Array.isArray(s.items) && s.items.length > 0
    ).length;
    await recordShelfReorganizedEvent({
      mode: 'auto_sort',
      movedCount: totalSortedItems,
      shelfCount: activeShelfCount,
    });

    const library = await getFullLibrary();
    res.json(library);
  } catch (error) {
    console.error('Error applying sort:', error);
    res.status(500).json({ error: 'Failed to apply sort' });
  }
});

// =============================================
// Shelf Organization (Flow Blocks)
// =============================================

// GET /api/library/organization - saved blocks + library headroom
router.get('/organization', async (_req: Request, res: Response) => {
  try {
    res.json(await getOrganization());
  } catch (error) {
    console.error('Error fetching organization:', error);
    res.status(500).json({ error: 'Failed to fetch organization rules' });
  }
});

// PUT /api/library/organization - replace all blocks + headroom (protected)
router.put('/organization', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { blocks, headroom_units } = req.body;
    if (!Array.isArray(blocks)) {
      return res.status(400).json({ error: 'blocks must be an array' });
    }
    await saveOrganization(blocks, headroom_units);
    res.json(await getOrganization());
  } catch (error) {
    console.error('Error saving organization:', error);
    res.status(500).json({ error: 'Failed to save organization rules' });
  }
});

// POST /api/library/organization/preview - draft-block layout preview (protected)
router.post('/organization/preview', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { blocks, headroom_units } = req.body;
    const result = await evaluateOrganization(blocks, headroom_units);
    res.json(result);
  } catch (error) {
    console.error('Error previewing organization:', error);
    res.status(500).json({ error: 'Failed to preview organization' });
  }
});

// POST /api/library/organization/apply - save blocks and commit layout (protected)
router.post('/organization/apply', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { blocks, headroom_units } = req.body;
    if (!Array.isArray(blocks)) {
      return res.status(400).json({ error: 'blocks must be an array' });
    }
    await saveOrganization(blocks, headroom_units);
    const savedBlocks = await loadBlocks();
    const result = await evaluateOrganization(
      savedBlocks.map((b) => ({ ...b, id: b.id })),
      headroom_units
    );
    await commitLayout(result);

    const organizedItemCount = result.shelves.reduce(
      (sum, s) => sum + s.items.length,
      0
    );
    const organizedShelfCount = result.shelves.filter((s) => s.items.length > 0).length;
    await recordShelfReorganizedEvent({
      mode: 'organization',
      movedCount: organizedItemCount,
      shelfCount: organizedShelfCount,
    });

    const library = await getFullLibrary();
    res.json({ library, preview: result });
  } catch (error) {
    console.error('Error applying organization:', error);
    res.status(500).json({ error: 'Failed to apply organization' });
  }
});

// =============================================
// Shelving Queue (Minimal-Ripple Assistant)
// =============================================

// POST /api/library/shelving-queue/plan (protected)
router.post('/shelving-queue/plan', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { item_ids, boundary_mode } = req.body;
    if (!Array.isArray(item_ids)) {
      return res.status(400).json({ error: 'item_ids must be an array' });
    }
    const ids = item_ids.map((id: unknown) => Number(id)).filter((id: number) => Number.isInteger(id) && id > 0);
    const plan = await planShelving(
      ids,
      boundary_mode === 'share' || boundary_mode === 'shift' ? boundary_mode : undefined
    );
    res.json(plan);
  } catch (error) {
    console.error('Error planning shelving:', error);
    res.status(500).json({ error: 'Failed to plan shelving' });
  }
});

// POST /api/library/shelving-queue/apply (protected)
// Recomputes the plan server-side from the submitted items, then commits.
router.post('/shelving-queue/apply', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { item_ids, boundary_mode } = req.body;
    if (!Array.isArray(item_ids)) {
      return res.status(400).json({ error: 'item_ids must be an array' });
    }
    const ids = item_ids.map((id: unknown) => Number(id)).filter((id: number) => Number.isInteger(id) && id > 0);
    const plan = await planShelving(
      ids,
      boundary_mode === 'share' || boundary_mode === 'shift' ? boundary_mode : undefined
    );
    const placements = await loadEnginePlacements();
    await commitShelvingPlan(plan, placements);

    const touchedShelves = plan.shelf_diffs.filter((d) => d.touched).length;
    if (ids.length > 0 && touchedShelves > 0) {
      await recordShelfReorganizedEvent({
        mode: 'shelving_queue',
        movedCount: ids.length,
        shelfCount: touchedShelves,
      });
    }

    const library = await getFullLibrary();
    res.json(library);
  } catch (error) {
    console.error('Error applying shelving plan:', error);
    res.status(500).json({ error: 'Failed to apply shelving plan' });
  }
});

// =============================================
// Placement Pinning
// =============================================

// PUT /api/library/placements/:id/pin (protected)
router.put('/placements/:id/pin', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { is_pinned } = req.body;

    const existing = await db('shelf_placements').where('id', id).first();
    if (!existing) {
      return res.status(404).json({ error: 'Placement not found' });
    }

    await db('shelf_placements').where('id', id).update({ is_pinned: is_pinned ? 1 : 0 });
    const updated = await db('shelf_placements').where('id', id).first();
    res.json(updated);
  } catch (error) {
    console.error('Error updating pin:', error);
    res.status(500).json({ error: 'Failed to update pin' });
  }
});

// =============================================
// Shelf Photos (Real-Shelf Gallery)
// =============================================

async function listShelfPhotos(groupId?: number) {
  const library = await db('physical_library').first();
  if (!library) return [];
  let query = db('shelf_photos')
    .leftJoin('shelf_groups', 'shelf_photos.group_id', 'shelf_groups.id')
    .where('shelf_photos.library_id', library.id)
    .select('shelf_photos.*', 'shelf_groups.display_name as group_display_name')
    .orderBy('shelf_photos.sort_order', 'asc')
    .orderBy('shelf_photos.id', 'asc');
  if (groupId !== undefined) {
    query = query.where('shelf_photos.group_id', groupId);
  }
  const rows = await query;
  return rows.map((r: any) => ({
    ...r,
    frame: (() => {
      try {
        return r.frame ? JSON.parse(r.frame) : null;
      } catch {
        return null;
      }
    })(),
  }));
}

// GET /api/library/photos
router.get('/photos', async (req: Request, res: Response) => {
  try {
    const groupId = req.query.group_id !== undefined ? Number(req.query.group_id) : undefined;
    res.json(await listShelfPhotos(groupId !== undefined && Number.isInteger(groupId) ? groupId : undefined));
  } catch (error) {
    console.error('Error fetching shelf photos:', error);
    res.status(500).json({ error: 'Failed to fetch shelf photos' });
  }
});

// POST /api/library/photos (protected, multipart image upload)
router.post('/photos', authMiddleware, upload.single('image'), async (req: Request, res: Response) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No image uploaded' });
    }
    const library = await db('physical_library').first();
    if (!library) {
      return res.status(404).json({ error: 'Physical library not found' });
    }

    const { group_id, shelf_id, caption } = req.body;
    const groupIdNum = group_id !== undefined && group_id !== '' && group_id !== 'null' ? Number(group_id) : null;
    if (groupIdNum !== null) {
      const group = await db('shelf_groups').where('id', groupIdNum).first();
      if (!group) {
        return res.status(400).json({ error: 'Shelf group not found' });
      }
    }
    const shelfIdNum = shelf_id !== undefined && shelf_id !== '' && shelf_id !== 'null' ? Number(shelf_id) : null;

    const maxOrder = await db('shelf_photos')
      .where('library_id', library.id)
      .max('sort_order as max')
      .first();

    const [id] = await db('shelf_photos').insert({
      library_id: library.id,
      group_id: groupIdNum,
      shelf_id: shelfIdNum,
      image_url: `/uploads/${req.file.filename}`,
      caption: caption ? String(caption).slice(0, 500) : null,
      sort_order: (maxOrder?.max ?? -1) + 1,
    });

    const photo = await db('shelf_photos').where('id', id).first();
    const photoGroup = groupIdNum
      ? await db('shelf_groups').where('id', groupIdNum).first()
      : null;
    const photoShelf = shelfIdNum
      ? await db('shelves').where('id', shelfIdNum).first()
      : null;
    await recordShelfPhotoAddedEvent({
      photoId: Number(id),
      groupName: photoGroup?.display_name || null,
      shelfName: photoShelf?.display_name || null,
      caption: photo.caption || null,
      imageUrl: photo.image_url,
    });
    res.status(201).json(photo);
  } catch (error) {
    console.error('Error uploading shelf photo:', error);
    res.status(500).json({ error: 'Failed to upload shelf photo' });
  }
});

// PUT /api/library/photos/reorder (protected) — must be registered before /photos/:id
router.put('/photos/reorder', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { order } = req.body; // Array of { id, sort_order }
    if (!Array.isArray(order)) {
      return res.status(400).json({ error: 'order must be an array of { id, sort_order }' });
    }
    await db.transaction(async (trx) => {
      for (const item of order) {
        await trx('shelf_photos').where('id', item.id).update({ sort_order: item.sort_order });
      }
    });
    res.json({ message: 'Photos reordered successfully' });
  } catch (error) {
    console.error('Error reordering shelf photos:', error);
    res.status(500).json({ error: 'Failed to reorder shelf photos' });
  }
});

// PUT /api/library/photos/:id (protected)
router.put('/photos/:id', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { caption, group_id, shelf_id, frame, sort_order } = req.body;

    const existing = await db('shelf_photos').where('id', id).first();
    if (!existing) {
      return res.status(404).json({ error: 'Shelf photo not found' });
    }

    const updateData: any = {};
    if (caption !== undefined) updateData.caption = caption === null ? null : String(caption).slice(0, 500);
    if (group_id !== undefined) updateData.group_id = group_id === null ? null : Number(group_id);
    if (shelf_id !== undefined) updateData.shelf_id = shelf_id === null ? null : Number(shelf_id);
    if (frame !== undefined) updateData.frame = frame === null ? null : JSON.stringify(frame);
    if (sort_order !== undefined) updateData.sort_order = Number(sort_order);

    await db('shelf_photos').where('id', id).update(updateData);
    const updated = await db('shelf_photos').where('id', id).first();
    res.json(updated);
  } catch (error) {
    console.error('Error updating shelf photo:', error);
    res.status(500).json({ error: 'Failed to update shelf photo' });
  }
});

// DELETE /api/library/photos/:id (protected) — removes row + uploaded file
router.delete('/photos/:id', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const existing = await db('shelf_photos').where('id', id).first();
    if (!existing) {
      return res.status(404).json({ error: 'Shelf photo not found' });
    }

    await removeEventsForShelfPhoto(Number(id));
    await db('shelf_photos').where('id', id).delete();

    // Delete the underlying file, contained inside UPLOAD_DIR.
    if (existing.image_url && String(existing.image_url).startsWith('/uploads/')) {
      const filename = path.basename(String(existing.image_url));
      const filePath = path.join(path.resolve(UPLOAD_DIR), filename);
      if (filePath.startsWith(path.resolve(UPLOAD_DIR) + path.sep) && fs.existsSync(filePath)) {
        try {
          fs.unlinkSync(filePath);
          deleteThumbnailsForFile(filename);
        } catch (unlinkError) {
          console.warn('Could not delete shelf photo file:', unlinkError);
        }
      }
    }

    res.json({ message: 'Shelf photo deleted successfully' });
  } catch (error) {
    console.error('Error deleting shelf photo:', error);
    res.status(500).json({ error: 'Failed to delete shelf photo' });
  }
});

export default router;
