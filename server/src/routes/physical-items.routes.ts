import { Router, Request, Response } from 'express';
import { db } from '../database';
import { authMiddleware, isRequestAdmin } from '../middleware/auth.middleware';
import { calculateSortName } from '../utils/sort-name.util';
import {
  applyEditionTagFilter,
  applyVersionTagFilter,
  buildCanonicalEditionTagMap,
  buildCanonicalVersionTagMap,
  normalizeEditionNotes,
  normalizeVersionNotes,
} from '../utils/edition-tags.util';
import { applyItemActorFilter, applyItemDirectorFilter } from '../utils/person-filter.util';
import { applyItemRatingFilter } from '../utils/rating-filter.util';
import {
  extractAsinFromStoreLinks,
  normalizeAsin,
  normalizeBarcode,
  normalizeCost,
} from '../utils/identifiers.util';
import {
  CustomImageEntry,
  parseCustomImagesFromRow,
  resolveCustomImagesForWrite,
} from '../utils/custom-images.util';
import {
  isValidCaseType,
  resolveItemDimensionsMm,
  stripRedundantPackagingTags,
} from '../utils/case-presets.util';
import { extractSpineColors } from '../services/color.service';
import { letterboxdService } from '../services/letterboxd.service';
import {
  recordBulkItemsAddedEvents,
  recordItemAddedEvent,
  removeEventsForPhysicalItem,
  syncItemUpdatedEventFields,
} from '../services/collection-events.service';

const router = Router();

interface PhysicalItem {
  id?: number;
  name: string;
  sort_name?: string;
  physical_format: string; // JSON string of array
  edition_notes?: string;
  notes?: string;
  notes_public?: boolean;
  archived?: boolean;
  archive_reason?: string | null;
  custom_image_url?: string | null;
  custom_images?: string | CustomImageEntry[] | null;
  purchase_date?: string;
  cost?: number | null;
  store_links?: string; // JSON string of array
  primary_series_id?: number | null; // Legacy - still used but being phased out
  sort_series_id?: number | null; // Used for sorting by series
  created_at?: string;
  updated_at?: string;
}

interface PhysicalItemWithMedia extends PhysicalItem {
  media: Array<{
    id: number;
    link_id?: number;
    title: string;
    tmdb_id?: number;
    synopsis?: string;
    cover_art_url?: string;
    release_date?: string;
    director?: string;
    cast?: string[];
    disc_number?: number;
    version_notes?: string | null;
  }>;
}

function parsePositiveMmOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? Math.round(num * 10) / 10 : null;
}

function parseNullableBoolean(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (value === true || value === 1 || value === 'true' || value === '1') return 1;
  if (value === false || value === 0 || value === 'false' || value === '0') return 0;
  return null;
}

function buildCaseMetadataFields(item: any, parsedCustomImages: CustomImageEntry[], mediaCount?: number) {
  const resolved = resolveItemDimensionsMm({
    physical_format: item.physical_format,
    edition_notes: item.edition_notes,
    thickness_units: item.thickness_units,
    width_mm: item.width_mm,
    height_mm: item.height_mm,
    depth_mm: item.depth_mm,
    case_type: item.case_type,
    has_slipcover: item.has_slipcover,
    custom_images: parsedCustomImages,
    custom_image_url: item.custom_image_url,
    media_count: mediaCount,
  });
  return {
    case_type: isValidCaseType(item.case_type) ? item.case_type : null,
    has_slipcover:
      item.has_slipcover === null || item.has_slipcover === undefined
        ? null
        : Boolean(item.has_slipcover),
    effective_case_type: resolved.effectiveCaseType,
    effective_has_slipcover: resolved.effectiveHasSlipcover,
    effective_width_mm: resolved.widthMm,
    effective_height_mm: resolved.heightMm,
    effective_depth_mm: resolved.depthMm,
  };
}

/**
 * GET /api/physical-items
 * Get all physical items with their linked media
 */
router.get('/', async (req: Request, res: Response) => {
  try {
    const {
      format, genres, decades, editions, edition, versions, version,
      case_type, case_types, has_slipcover, case_type_status,
      series, director, actor, rating, sort_by = 'created_at', sort_order = 'desc',
      search, media_type, archived, page = '1', limit = '24',
    } = req.query;

    const isAdmin = isRequestAdmin(req);
    const showArchived = isAdmin && (archived === 'true' || archived === '1');
    const costPublicSetting = !isAdmin
      ? await db('settings').where({ key: 'cost_public' }).first()
      : null;
    const canSeeCost = isAdmin || costPublicSetting?.value === 'true';

    // Start with base query - fetch physical items WITHOUT joins first
    // This ensures all items are returned, then we'll filter and attach media separately
    let query = db('physical_items')
      .select('physical_items.*');

    // Filter by archived status (archived items are only visible when admin explicitly filters for them)
    if (showArchived) {
      query = query.where('physical_items.archived', 1);
    } else {
      query = query.where(function() {
        this.where('physical_items.archived', 0).orWhereNull('physical_items.archived');
      });
    }

    // Filter by media_type if specified (include physical item if ANY linked media matches)
    if (media_type && typeof media_type === 'string' && media_type !== 'all') {
      if (media_type === 'movie') {
        query = query.whereRaw(`EXISTS (
          SELECT 1 FROM physical_item_media
          JOIN media ON physical_item_media.media_id = media.id
          WHERE physical_item_media.physical_item_id = physical_items.id
          AND (media.media_type = 'movie' OR media.media_type IS NULL)
        )`);
      } else {
        query = query.whereRaw(`EXISTS (
          SELECT 1 FROM physical_item_media
          JOIN media ON physical_item_media.media_id = media.id
          WHERE physical_item_media.physical_item_id = physical_items.id
          AND media.media_type = ?
        )`, [media_type]);
      }
    }

    // Filter by format if specified (support multi-select: comma-separated)
    if (format && format !== 'all') {
      const formats = typeof format === 'string' ? format.split(',').map(f => String(f).trim()) : [String(format)];
      if (formats.length > 0) {
        query = query.where(function() {
          formats.forEach((f: string, index: number) => {
            if (index === 0) {
              this.where('physical_items.physical_format', 'like', `%"${f}"%`);
            } else {
              this.orWhere('physical_items.physical_format', 'like', `%"${f}"%`);
            }
          });
        });
      }
    }

    // Filter by genres if specified (multi-select: comma-separated genre IDs)
    if (genres && typeof genres === 'string') {
      const genreIds = genres.split(',').map(g => parseInt(g.trim())).filter(id => !isNaN(id));
      if (genreIds.length > 0) {
        query = query.where(function() {
          genreIds.forEach((genreId: number, index: number) => {
            if (index === 0) {
              this.whereRaw(`EXISTS (
                SELECT 1 FROM physical_item_media
                JOIN media ON physical_item_media.media_id = media.id
                WHERE physical_item_media.physical_item_id = physical_items.id
                AND EXISTS (
                  SELECT 1 FROM json_each(media.genres) 
                  WHERE json_extract(json_each.value, '$.id') = ?
                )
              )`, [genreId]);
            } else {
              this.orWhereRaw(`EXISTS (
                SELECT 1 FROM physical_item_media
                JOIN media ON physical_item_media.media_id = media.id
                WHERE physical_item_media.physical_item_id = physical_items.id
                AND EXISTS (
                  SELECT 1 FROM json_each(media.genres) 
                  WHERE json_extract(json_each.value, '$.id') = ?
                )
              )`, [genreId]);
            }
          });
        });
      }
    }

    // Filter by decades if specified (multi-select: comma-separated decade strings like "1990,2000")
    if (decades && typeof decades === 'string') {
      const decadeStrings = decades.split(',').map(d => d.trim()).filter(d => d.length > 0);
      if (decadeStrings.length > 0) {
        query = query.where(function() {
          decadeStrings.forEach((decadeStr: string, index: number) => {
            // Extract decade number (e.g., "1990" or "1990s" -> 1990)
            const decadeNum = parseInt(decadeStr.replace(/s$/, ''));
            if (!isNaN(decadeNum)) {
              const startYear = decadeNum;
              const endYear = decadeNum + 9;
              if (index === 0) {
                this.whereRaw(`EXISTS (
                  SELECT 1 FROM physical_item_media
                  JOIN media ON physical_item_media.media_id = media.id
                  WHERE physical_item_media.physical_item_id = physical_items.id
                  AND media.release_date IS NOT NULL
                  AND CAST(SUBSTR(media.release_date, 1, 4) AS INTEGER) >= ?
                  AND CAST(SUBSTR(media.release_date, 1, 4) AS INTEGER) <= ?
                )`, [startYear, endYear]);
              } else {
                this.orWhereRaw(`EXISTS (
                  SELECT 1 FROM physical_item_media
                  JOIN media ON physical_item_media.media_id = media.id
                  WHERE physical_item_media.physical_item_id = physical_items.id
                  AND media.release_date IS NOT NULL
                  AND CAST(SUBSTR(media.release_date, 1, 4) AS INTEGER) >= ?
                  AND CAST(SUBSTR(media.release_date, 1, 4) AS INTEGER) <= ?
                )`, [startYear, endYear]);
              }
            }
          });
        });
      }
    }

    // Filter by edition tags if specified (multi-select: comma-separated tags)
    if (editions || edition) {
      query = applyEditionTagFilter(query, editions || edition);
    }

    // Filter by movie version tags if specified (multi-select: comma-separated tags)
    if (versions || version) {
      query = applyVersionTagFilter(query, versions || version);
    }

    // Filter by unconfirmed/confirmed case_type status
    if (case_type_status === 'unconfirmed') {
      query = query.whereNull('physical_items.case_type');
    } else if (case_type_status === 'confirmed') {
      query = query.whereNotNull('physical_items.case_type');
    }

    // Filter by effective case_type and/or has_slipcover (consistent with facets)
    const rawCaseTypesParam = case_types || case_type;
    const requestedCaseTypes =
      typeof rawCaseTypesParam === 'string'
        ? rawCaseTypesParam.split(',').map((c) => c.trim()).filter(isValidCaseType)
        : [];
    const requestedSlipcover =
      has_slipcover === 'true' || has_slipcover === '1'
        ? true
        : has_slipcover === 'false' || has_slipcover === '0'
        ? false
        : undefined;

    if (requestedCaseTypes.length > 0 || requestedSlipcover !== undefined) {
      const candidateRows = await db('physical_items')
        .where(function () {
          if (showArchived) {
            this.where('physical_items.archived', 1);
          } else {
            this.where('physical_items.archived', 0).orWhereNull('physical_items.archived');
          }
        })
        .select(
          'id',
          'physical_format',
          'edition_notes',
          'thickness_units',
          'width_mm',
          'height_mm',
          'depth_mm',
          'case_type',
          'has_slipcover',
          'custom_images',
          'custom_image_url'
        );
      const wantedTypes = new Set(requestedCaseTypes);
      const matchedIds: number[] = [];
      for (const row of candidateRows) {
        const resolved = resolveItemDimensionsMm(row);
        if (wantedTypes.size > 0 && !wantedTypes.has(resolved.effectiveCaseType)) continue;
        if (requestedSlipcover !== undefined && resolved.effectiveHasSlipcover !== requestedSlipcover) continue;
        matchedIds.push(row.id);
      }
      if (matchedIds.length === 0) {
        query = query.whereRaw('1 = 0');
      } else {
        query = query.where(function () {
          const CHUNK = 500;
          for (let i = 0; i < matchedIds.length; i += CHUNK) {
            const slice = matchedIds.slice(i, i + CHUNK);
            if (i === 0) this.whereIn('physical_items.id', slice);
            else this.orWhereIn('physical_items.id', slice);
          }
        });
      }
    }

    if (director) {
      query = applyItemDirectorFilter(query, director);
    }

    if (actor) {
      query = applyItemActorFilter(query, actor);
    }

    if (rating) {
      query = applyItemRatingFilter(query, rating);
    }

    // Filter by series if specified (multi-select: comma-separated series IDs)
    if (series && typeof series === 'string') {
      const seriesIds = series.split(',').map(s => parseInt(s.trim(), 10)).filter(id => !isNaN(id));
      if (seriesIds.length > 0) {
        query = query.where(function() {
          seriesIds.forEach((seriesId: number, index: number) => {
            const clause = `(
              physical_items.sort_series_id = ?
              OR physical_items.primary_series_id = ?
              OR EXISTS (
                SELECT 1 FROM physical_item_media
                JOIN media ON physical_item_media.media_id = media.id
                LEFT JOIN movie_series ON movie_series.media_id = media.id
                WHERE physical_item_media.physical_item_id = physical_items.id
                AND (movie_series.series_id = ? OR media.primary_series_id = ?)
              )
            )`;
            const bindings = [seriesId, seriesId, seriesId, seriesId];
            if (index === 0) {
              this.whereRaw(clause, bindings);
            } else {
              this.orWhereRaw(clause, bindings);
            }
          });
        });
      }
    }

    // Search functionality
    if (search && typeof search === 'string' && search.trim() !== '') {
      const searchTerm = `%${search.trim()}%`;
      const compactBarcodeTerm = `%${search.trim().replace(/[\s-]+/g, '')}%`;
      query = query.where(function() {
        this.where('physical_items.name', 'like', searchTerm)
          .orWhere('physical_items.edition_notes', 'like', searchTerm)
          .orWhere('physical_items.barcode', 'like', compactBarcodeTerm)
          .orWhere('physical_items.asin', 'like', searchTerm)
          .orWhereRaw(`EXISTS (
            SELECT 1 FROM physical_item_media
            JOIN media ON physical_item_media.media_id = media.id
            WHERE physical_item_media.physical_item_id = physical_items.id
            AND (
              media.title LIKE ? OR
              media.original_title LIKE ? OR
              media.tv_show_name LIKE ? OR
              media.director LIKE ? OR
              media.synopsis LIKE ? OR
              physical_item_media.version_notes LIKE ? OR
              EXISTS (
                SELECT 1 FROM json_each(media.cast) 
                WHERE json_each.value LIKE ?
              )
            )
          )`, [searchTerm, searchTerm, searchTerm, searchTerm, searchTerm, searchTerm, searchTerm]);
      });
    }

    // Apply sorting based on sort_by parameter
    const sortDirection = sort_order === 'asc' ? 'asc' : 'desc';
    const isSeriesSort = sort_by === 'series_sort';
    
    if (sort_by === 'title') {
      // Sort by physical item sort_name (fallback to name if sort_name is null)
      query = query.orderByRaw('COALESCE(physical_items.sort_name, physical_items.name) ' + sortDirection);
    } else if (isSeriesSort) {
      // For series_sort, skip SQL-level sorting - will be handled after fetching series data
      // No orderBy clause here
    } else if (sort_by === 'director_last_name') {
      // Sort by director - use subquery to get first media's director
      query = query.orderByRaw(`(
        SELECT SUBSTR(media.director, INSTR(media.director || ' ', ' ') + 1)
        FROM physical_item_media
        JOIN media ON physical_item_media.media_id = media.id
        WHERE physical_item_media.physical_item_id = physical_items.id
        AND media.director IS NOT NULL AND media.director != ''
        LIMIT 1
      ) ${sortDirection.toUpperCase()} NULLS LAST`);
    } else if (sort_by === 'release_date') {
      // Sort by earliest release date among linked media
      query = query.orderByRaw(`(
        SELECT MIN(media.release_date)
        FROM physical_item_media
        JOIN media ON physical_item_media.media_id = media.id
        WHERE physical_item_media.physical_item_id = physical_items.id
      ) ${sortDirection.toUpperCase()} NULLS LAST`);
    } else if (sort_by === 'physical_format') {
      // Sort by physical format
      query = query.orderBy('physical_items.physical_format', sortDirection);
    } else {
      // Default to created_at
      query = query.orderBy('physical_items.created_at', sortDirection);
    }

    // Get total count for pagination - use same filters but without joins
    let countQuery = db('physical_items');

    // Filter by archived status in count query
    if (showArchived) {
      countQuery = countQuery.where('physical_items.archived', 1);
    } else {
      countQuery = countQuery.where(function() {
        this.where('physical_items.archived', 0).orWhereNull('physical_items.archived');
      });
    }

    // Apply the same filters as the main query
    if (media_type && typeof media_type === 'string' && media_type !== 'all') {
      if (media_type === 'movie') {
        countQuery = countQuery.whereRaw(`EXISTS (
          SELECT 1 FROM physical_item_media
          JOIN media ON physical_item_media.media_id = media.id
          WHERE physical_item_media.physical_item_id = physical_items.id
          AND (media.media_type = 'movie' OR media.media_type IS NULL)
        )`);
      } else {
        countQuery = countQuery.whereRaw(`EXISTS (
          SELECT 1 FROM physical_item_media
          JOIN media ON physical_item_media.media_id = media.id
          WHERE physical_item_media.physical_item_id = physical_items.id
          AND media.media_type = ?
        )`, [media_type]);
      }
    }

    if (format && format !== 'all') {
      const formats = typeof format === 'string' ? format.split(',').map(f => String(f).trim()) : [String(format)];
      if (formats.length > 0) {
        countQuery = countQuery.where(function() {
          formats.forEach((f: string, index: number) => {
            if (index === 0) {
              this.where('physical_items.physical_format', 'like', `%"${f}"%`);
            } else {
              this.orWhere('physical_items.physical_format', 'like', `%"${f}"%`);
            }
          });
        });
      }
    }

    // Filter by genres in count query
    if (genres && typeof genres === 'string') {
      const genreIds = genres.split(',').map(g => parseInt(g.trim())).filter(id => !isNaN(id));
      if (genreIds.length > 0) {
        countQuery = countQuery.where(function() {
          genreIds.forEach((genreId: number, index: number) => {
            if (index === 0) {
              this.whereRaw(`EXISTS (
                SELECT 1 FROM physical_item_media
                JOIN media ON physical_item_media.media_id = media.id
                WHERE physical_item_media.physical_item_id = physical_items.id
                AND EXISTS (
                  SELECT 1 FROM json_each(media.genres) 
                  WHERE json_extract(json_each.value, '$.id') = ?
                )
              )`, [genreId]);
            } else {
              this.orWhereRaw(`EXISTS (
                SELECT 1 FROM physical_item_media
                JOIN media ON physical_item_media.media_id = media.id
                WHERE physical_item_media.physical_item_id = physical_items.id
                AND EXISTS (
                  SELECT 1 FROM json_each(media.genres) 
                  WHERE json_extract(json_each.value, '$.id') = ?
                )
              )`, [genreId]);
            }
          });
        });
      }
    }

    // Filter by decades in count query
    if (decades && typeof decades === 'string') {
      const decadeStrings = decades.split(',').map(d => d.trim()).filter(d => d.length > 0);
      if (decadeStrings.length > 0) {
        countQuery = countQuery.where(function() {
          decadeStrings.forEach((decadeStr: string, index: number) => {
            const decadeNum = parseInt(decadeStr.replace(/s$/, ''));
            if (!isNaN(decadeNum)) {
              const startYear = decadeNum;
              const endYear = decadeNum + 9;
              if (index === 0) {
                this.whereRaw(`EXISTS (
                  SELECT 1 FROM physical_item_media
                  JOIN media ON physical_item_media.media_id = media.id
                  WHERE physical_item_media.physical_item_id = physical_items.id
                  AND media.release_date IS NOT NULL
                  AND CAST(SUBSTR(media.release_date, 1, 4) AS INTEGER) >= ?
                  AND CAST(SUBSTR(media.release_date, 1, 4) AS INTEGER) <= ?
                )`, [startYear, endYear]);
              } else {
                this.orWhereRaw(`EXISTS (
                  SELECT 1 FROM physical_item_media
                  JOIN media ON physical_item_media.media_id = media.id
                  WHERE physical_item_media.physical_item_id = physical_items.id
                  AND media.release_date IS NOT NULL
                  AND CAST(SUBSTR(media.release_date, 1, 4) AS INTEGER) >= ?
                  AND CAST(SUBSTR(media.release_date, 1, 4) AS INTEGER) <= ?
                )`, [startYear, endYear]);
              }
            }
          });
        });
      }
    }

    // Filter by edition tags in count query
    if (editions || edition) {
      countQuery = applyEditionTagFilter(countQuery, editions || edition);
    }

    // Filter by movie version tags in count query
    if (versions || version) {
      countQuery = applyVersionTagFilter(countQuery, versions || version);
    }

    if (director) {
      countQuery = applyItemDirectorFilter(countQuery, director);
    }

    if (actor) {
      countQuery = applyItemActorFilter(countQuery, actor);
    }

    if (rating) {
      countQuery = applyItemRatingFilter(countQuery, rating);
    }

    // Filter by series in count query
    if (series && typeof series === 'string') {
      const seriesIds = series.split(',').map(s => parseInt(s.trim(), 10)).filter(id => !isNaN(id));
      if (seriesIds.length > 0) {
        countQuery = countQuery.where(function() {
          seriesIds.forEach((seriesId: number, index: number) => {
            const clause = `(
              physical_items.sort_series_id = ?
              OR physical_items.primary_series_id = ?
              OR EXISTS (
                SELECT 1 FROM physical_item_media
                JOIN media ON physical_item_media.media_id = media.id
                LEFT JOIN movie_series ON movie_series.media_id = media.id
                WHERE physical_item_media.physical_item_id = physical_items.id
                AND (movie_series.series_id = ? OR media.primary_series_id = ?)
              )
            )`;
            const bindings = [seriesId, seriesId, seriesId, seriesId];
            if (index === 0) {
              this.whereRaw(clause, bindings);
            } else {
              this.orWhereRaw(clause, bindings);
            }
          });
        });
      }
    }

    if (search && typeof search === 'string' && search.trim() !== '') {
      const searchTerm = `%${search.trim()}%`;
      const compactBarcodeTerm = `%${search.trim().replace(/[\s-]+/g, '')}%`;
      countQuery = countQuery.where(function() {
        this.where('physical_items.name', 'like', searchTerm)
          .orWhere('physical_items.edition_notes', 'like', searchTerm)
          .orWhere('physical_items.barcode', 'like', compactBarcodeTerm)
          .orWhere('physical_items.asin', 'like', searchTerm)
          .orWhereRaw(`EXISTS (
            SELECT 1 FROM physical_item_media
            JOIN media ON physical_item_media.media_id = media.id
            WHERE physical_item_media.physical_item_id = physical_items.id
            AND (
              media.title LIKE ? OR
              media.original_title LIKE ? OR
              media.tv_show_name LIKE ? OR
              media.director LIKE ? OR
              media.synopsis LIKE ? OR
              physical_item_media.version_notes LIKE ? OR
              EXISTS (
                SELECT 1 FROM json_each(media.cast) 
                WHERE json_each.value LIKE ?
              )
            )
          )`, [searchTerm, searchTerm, searchTerm, searchTerm, searchTerm, searchTerm, searchTerm]);
      });
    }

    const matchingRows = await countQuery.select('physical_items.id');
    const matchingIds = matchingRows.map((row: any) => Number(row.id));
    const total = matchingIds.length;

    // Calculate pagination
    const pageNum = parseInt(page as string, 10);
    const limitNum = parseInt(limit as string, 10);
    const offset = (pageNum - 1) * limitNum;
    const totalPages = Math.ceil(total / limitNum);

    // For series_sort, fetch ALL items first (no pagination), then sort and paginate
    // For other sorts, apply pagination at SQL level
    if (!isSeriesSort) {
      query = query.limit(limitNum).offset(offset);
    }

    const physicalItems = await query;

    // Get all physical item IDs for batch fetching media
    const itemIds = physicalItems.map(item => item.id);

    // Fetch shelf placements for all items (for showing location info)
    const allPlacements = itemIds.length > 0 ? await db('shelf_placements')
      .leftJoin('shelves', 'shelf_placements.shelf_id', 'shelves.id')
      .leftJoin('shelf_groups', 'shelves.group_id', 'shelf_groups.id')
      .whereIn('shelf_placements.physical_item_id', itemIds)
      .select(
        'shelf_placements.id',
        'shelf_placements.shelf_id',
        'shelf_placements.physical_item_id',
        'shelf_placements.position',
        'shelves.display_name as shelf_display_name',
        'shelf_groups.display_name as group_display_name'
      ) : [];

    const placementByItemId = new Map<number, any>();
    allPlacements.forEach((p: any) => {
      placementByItemId.set(p.physical_item_id, {
        id: p.id,
        shelf_id: p.shelf_id,
        physical_item_id: p.physical_item_id,
        position: p.position,
        shelf_display_name: p.shelf_display_name,
        group_display_name: p.group_display_name,
      });
    });
    
    // Fetch all linked media for all physical items in a single query (eliminates N+1 problem)
    const allLinkedMedia = itemIds.length > 0 ? await db('physical_item_media')
      .join('media', 'physical_item_media.media_id', 'media.id')
      .whereIn('physical_item_media.physical_item_id', itemIds)
      .select(
        'physical_item_media.physical_item_id',
        'physical_item_media.id as link_id',
        'media.*',
        'physical_item_media.disc_number',
        'physical_item_media.formats',
        'physical_item_media.version_notes'
      )
      .orderBy('physical_item_media.physical_item_id')
      .orderBy('physical_item_media.disc_number')
      .orderBy('physical_item_media.id') : [];

    // For series_sort, fetch series data and movie_series data
    let seriesMap = new Map<number, any>();
    let mediaSeriesMap = new Map<number, any[]>(); // media_id -> array of {series_id, sort_order}
    
    if (isSeriesSort && itemIds.length > 0) {
      // Fetch series data for physical items (via sort_series_id, falling back to primary_series_id for legacy)
      const physicalItemSeriesIds = physicalItems
        .map(item => item.sort_series_id || item.primary_series_id)
        .filter(id => id !== null && id !== undefined) as number[];
      
      // Also get series IDs from media's primary_series_id or movie_series associations
      const mediaIds = allLinkedMedia.map(m => m.id);
      
      // Get media's primary_series_id values
      const mediaPrimarySeriesIds = allLinkedMedia
        .map(m => m.primary_series_id)
        .filter(id => id !== null && id !== undefined) as number[];
      
      const mediaSeriesAssociations = mediaIds.length > 0 ? await db('movie_series')
        .whereIn('media_id', mediaIds)
        .select('media_id', 'series_id', 'sort_order') : [];
      
      // Get all unique series IDs
      const allSeriesIds = new Set<number>();
      physicalItemSeriesIds.forEach(id => allSeriesIds.add(id));
      mediaPrimarySeriesIds.forEach(id => allSeriesIds.add(id));
      mediaSeriesAssociations.forEach(assoc => allSeriesIds.add(assoc.series_id));
      
      // Fetch all series data
      if (allSeriesIds.size > 0) {
        const seriesData = await db('series')
          .whereIn('id', Array.from(allSeriesIds))
          .select('id', 'sort_name', 'internal_sort_method');
        
        seriesData.forEach(series => {
          seriesMap.set(series.id, series);
        });
      }
      
      // Build mediaSeriesMap: for each media, store its series associations
      // Also include primary_series_id if it exists
      allLinkedMedia.forEach(m => {
        if (m.primary_series_id) {
          if (!mediaSeriesMap.has(m.id)) {
            mediaSeriesMap.set(m.id, []);
          }
          // Add primary series as first entry (higher priority)
          mediaSeriesMap.get(m.id)!.unshift({
            series_id: m.primary_series_id,
            sort_order: null // Will be looked up from movie_series if needed
          });
        }
      });
      
      mediaSeriesAssociations.forEach(assoc => {
        if (!mediaSeriesMap.has(assoc.media_id)) {
          mediaSeriesMap.set(assoc.media_id, []);
        }
        // Check if this series is already in the map (from primary_series_id)
        const existing = mediaSeriesMap.get(assoc.media_id)!.find(
          ms => ms.series_id === assoc.series_id
        );
        if (!existing) {
          mediaSeriesMap.get(assoc.media_id)!.push({
            series_id: assoc.series_id,
            sort_order: assoc.sort_order
          });
        } else {
          // Update sort_order if it wasn't set
          if (existing.sort_order === null) {
            existing.sort_order = assoc.sort_order;
          }
        }
      });
    }

    // Fetch series data for all media items (for display in cards and detail modal)
    const allMediaIds = allLinkedMedia.map(m => m.id);
    let allMediaSeriesAssociations: any[] = [];
    let allSeriesData = new Map<number, any>();
    
    if (allMediaIds.length > 0 || physicalItems.length > 0) {
      if (allMediaIds.length > 0) {
        allMediaSeriesAssociations = await db('movie_series')
          .whereIn('media_id', allMediaIds)
          .select('media_id', 'series_id', 'sort_order');
      }
      
      const allSeriesIdsForDisplay = new Set<number>();
      allMediaSeriesAssociations.forEach(assoc => allSeriesIdsForDisplay.add(assoc.series_id));
      allLinkedMedia.forEach((m: any) => {
        if (m.primary_series_id) allSeriesIdsForDisplay.add(m.primary_series_id);
      });
      physicalItems.forEach((item: any) => {
        if (item.sort_series_id) allSeriesIdsForDisplay.add(item.sort_series_id);
        if (item.primary_series_id) allSeriesIdsForDisplay.add(item.primary_series_id);
      });
      
      if (allSeriesIdsForDisplay.size > 0) {
        const seriesRows = await db('series')
          .whereIn('id', Array.from(allSeriesIdsForDisplay))
          .select('id', 'name', 'sort_name');
        
        seriesRows.forEach(s => allSeriesData.set(s.id, s));
      }
    }

    // Group media by physical_item_id for efficient lookup
    const mediaByItemId = new Map<number, any[]>();
    allLinkedMedia.forEach((mediaItem: any) => {
      const itemId = mediaItem.physical_item_id;
      if (!mediaByItemId.has(itemId)) {
        mediaByItemId.set(itemId, []);
      }
      mediaByItemId.get(itemId)!.push(mediaItem);
    });

    // Build response with media grouped by physical item
    let physicalItemsWithMedia: PhysicalItemWithMedia[] = physicalItems.map((item) => {
      const linkedMedia = mediaByItemId.get(item.id) || [];
      const itemFallbackSeriesId = item.sort_series_id || item.primary_series_id;
      
      // Parse JSON fields
      const media = linkedMedia.map(m => {
        // Get series for this media item
        const mediaSeries = allMediaSeriesAssociations
          .filter(assoc => assoc.media_id === m.id)
          .map(assoc => allSeriesData.get(assoc.series_id))
          .filter(Boolean);

        const preferredSeriesId = m.primary_series_id || itemFallbackSeriesId;
        if (preferredSeriesId) {
          const existingIdx = mediaSeries.findIndex((s: any) => s.id === preferredSeriesId);
          if (existingIdx > 0) {
            const [preferred] = mediaSeries.splice(existingIdx, 1);
            mediaSeries.unshift(preferred);
          } else if (existingIdx === -1) {
            const preferred = allSeriesData.get(preferredSeriesId);
            if (preferred) {
              mediaSeries.unshift(preferred);
            }
          }
        }
        
        return {
          id: m.id,
          link_id: m.link_id,
          title: m.title,
          original_title: m.original_title || null,
          original_language: m.original_language || null,
          tmdb_id: m.tmdb_id,
          synopsis: m.synopsis,
          cover_art_url: m.cover_art_url,
          release_date: m.release_date,
          director: m.director,
          disc_number: m.disc_number,
          version_notes: m.version_notes || null,
          formats: m.formats ? (typeof m.formats === 'string' ? JSON.parse(m.formats) : m.formats) : [],
          cast: m.cast ? (typeof m.cast === 'string' ? JSON.parse(m.cast) : m.cast) : [],
          genres: m.genres ? (typeof m.genres === 'string' ? JSON.parse(m.genres) : m.genres) : [],
          series: mediaSeries.length > 0 ? mediaSeries : undefined,
          primary_series_id: m.primary_series_id,
          media_type: m.media_type,
          tv_show_tmdb_id: m.tv_show_tmdb_id,
          tv_show_name: m.tv_show_name,
          season_number: m.season_number,
          episode_count: m.episode_count,
          letterboxd_rating: m.letterboxd_rating ?? null,
          letterboxd_liked: Boolean(m.letterboxd_liked),
          letterboxd_watched: Boolean(m.letterboxd_watched),
          letterboxd_last_watched_date: m.letterboxd_last_watched_date || null,
          letterboxd_rewatch: Boolean(m.letterboxd_rewatch),
          letterboxd_uri: m.letterboxd_uri || null,
          letterboxd_updated_at: m.letterboxd_updated_at || null,
        };
      });

      // Clean up the aggregated fields from the main query
      const parsedCustomImages = parseCustomImagesFromRow(item.custom_images, item.custom_image_url);
      const cleanedItem: any = {
        ...item,
        custom_image_url: parsedCustomImages[0]?.url || item.custom_image_url || undefined,
        custom_images: parsedCustomImages,
        cost: canSeeCost ? normalizeCost(item.cost) : undefined,
        notes: isAdmin ? item.notes : (item.notes_public ? item.notes : undefined),
        notes_public: isAdmin ? Boolean(item.notes_public) : undefined,
        archived: isAdmin ? Boolean(item.archived) : undefined,
        archive_reason: isAdmin ? (item.archive_reason || null) : undefined,
        physical_format: item.physical_format ? (typeof item.physical_format === 'string' ? JSON.parse(item.physical_format) : item.physical_format) : [],
        store_links: item.store_links ? (typeof item.store_links === 'string' ? JSON.parse(item.store_links) : item.store_links) : [],
        thickness_units: item.thickness_units || 1,
        ...buildCaseMetadataFields(item, parsedCustomImages, media.length),
        shelf_placement: placementByItemId.get(item.id) || null,
        media,
      };

      if (!isAdmin) {
        delete cleanedItem.notes_public;
        delete cleanedItem.archived;
        delete cleanedItem.archive_reason;
        if (!canSeeCost) delete cleanedItem.cost;
      }

      return cleanedItem;
    });

    // For series_sort, perform post-processing sort
    if (isSeriesSort) {
      physicalItemsWithMedia.sort((a, b) => {
        // Determine primary series for each item
        const getPrimarySeries = (item: PhysicalItemWithMedia) => {
          // First check physical item's sort_series_id (or legacy primary_series_id)
          const sortSeriesId = item.sort_series_id || item.primary_series_id;
          if (sortSeriesId) {
            return seriesMap.get(sortSeriesId);
          }
          
          // Otherwise, check if any media has a primary_series_id or series association
          for (const mediaItem of item.media) {
            // Check if media has series associations (primary_series_id is already included)
            const mediaSeries = mediaSeriesMap.get(mediaItem.id);
            if (mediaSeries && mediaSeries.length > 0) {
              // Use the first series found (which is the primary if it exists)
              return seriesMap.get(mediaSeries[0].series_id);
            }
          }
          
          return null;
        };
        
        const seriesA = getPrimarySeries(a);
        const seriesB = getPrimarySeries(b);
        
        // Primary sort: Series sort_name (or physical item sort_name/name if no series)
        const primaryKeyA = seriesA?.sort_name || a.sort_name || a.name || '';
        const primaryKeyB = seriesB?.sort_name || b.sort_name || b.name || '';
        
        let primaryCompare = primaryKeyA.localeCompare(primaryKeyB, undefined, { sensitivity: 'base' });
        if (primaryCompare !== 0) {
          return sortDirection === 'asc' ? primaryCompare : -primaryCompare;
        }
        
        // Secondary sort: Based on series internal_sort_method
        if (seriesA && seriesB && seriesA.id === seriesB.id) {
          // Same series - apply internal sort method
          const sortMethod = seriesA.internal_sort_method || 'chronological';
          
          let secondaryKeyA: string | number | null = null;
          let secondaryKeyB: string | number | null = null;
          
          if (sortMethod === 'chronological') {
            // Sort by earliest release_date
            const datesA = a.media
              .map(m => m.release_date)
              .filter(d => d !== null && d !== undefined)
              .sort();
            const datesB = b.media
              .map(m => m.release_date)
              .filter(d => d !== null && d !== undefined)
              .sort();
            secondaryKeyA = datesA.length > 0 ? datesA[0] : null;
            secondaryKeyB = datesB.length > 0 ? datesB[0] : null;
          } else if (sortMethod === 'alphabetical') {
            // Sort by first title alphabetically
            const titlesA = a.media
              .map(m => m.title)
              .filter(t => t !== null && t !== undefined)
              .sort((x, y) => x.localeCompare(y, undefined, { sensitivity: 'base' }));
            const titlesB = b.media
              .map(m => m.title)
              .filter(t => t !== null && t !== undefined)
              .sort((x, y) => x.localeCompare(y, undefined, { sensitivity: 'base' }));
            secondaryKeyA = titlesA.length > 0 ? titlesA[0] : null;
            secondaryKeyB = titlesB.length > 0 ? titlesB[0] : null;
          } else if (sortMethod === 'custom') {
            // Sort by minimum sort_order from movie_series
            const sortOrdersA: number[] = [];
            const sortOrdersB: number[] = [];
            
            a.media.forEach(m => {
              const mediaSeries = mediaSeriesMap.get(m.id);
              if (mediaSeries) {
                mediaSeries.forEach(ms => {
                  if (ms.series_id === seriesA.id && ms.sort_order !== null) {
                    sortOrdersA.push(ms.sort_order);
                  }
                });
              }
            });
            
            b.media.forEach(m => {
              const mediaSeries = mediaSeriesMap.get(m.id);
              if (mediaSeries) {
                mediaSeries.forEach(ms => {
                  if (ms.series_id === seriesB.id && ms.sort_order !== null) {
                    sortOrdersB.push(ms.sort_order);
                  }
                });
              }
            });
            
            secondaryKeyA = sortOrdersA.length > 0 ? Math.min(...sortOrdersA) : null;
            secondaryKeyB = sortOrdersB.length > 0 ? Math.min(...sortOrdersB) : null;
          }
          
          // Compare secondary keys
          if (secondaryKeyA === null && secondaryKeyB === null) {
            // Both null - fall back to physical item sort_name/name
            const nameA = a.sort_name || a.name || '';
            const nameB = b.sort_name || b.name || '';
            const nameCompare = nameA.localeCompare(nameB, undefined, { sensitivity: 'base' });
            return sortDirection === 'asc' ? nameCompare : -nameCompare;
          } else if (secondaryKeyA === null) {
            return sortDirection === 'asc' ? 1 : -1; // nulls last
          } else if (secondaryKeyB === null) {
            return sortDirection === 'asc' ? -1 : 1; // nulls last
          } else {
            let secondaryCompare: number;
            if (typeof secondaryKeyA === 'string' && typeof secondaryKeyB === 'string') {
              secondaryCompare = secondaryKeyA.localeCompare(secondaryKeyB, undefined, { sensitivity: 'base' });
            } else {
              secondaryCompare = (secondaryKeyA as number) - (secondaryKeyB as number);
            }
            if (secondaryCompare !== 0) {
              return sortDirection === 'asc' ? secondaryCompare : -secondaryCompare;
            }
          }
        }
        
        // Fallback: sort by physical item sort_name/name
        const nameA = a.sort_name || a.name || '';
        const nameB = b.sort_name || b.name || '';
        const nameCompare = nameA.localeCompare(nameB, undefined, { sensitivity: 'base' });
        return sortDirection === 'asc' ? nameCompare : -nameCompare;
      });
      
      // Apply pagination after sorting
      physicalItemsWithMedia = physicalItemsWithMedia.slice(offset, offset + limitNum);
    }

    res.json({
      items: physicalItemsWithMedia,
      matchingIds,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages,
        hasNext: pageNum < totalPages,
        hasPrev: pageNum > 1,
      },
    });
  } catch (error) {
    console.error('Error fetching physical items:', error);
    res.status(500).json({ error: 'Failed to fetch physical items' });
  }
});

/**
 * POST /api/physical-items/bulk-confirm-case-types
 * Explicitly confirm case_type and has_slipcover on multiple items, with optional
 * opt-in removal of exact pure-packaging tags (Steelbook, Slipcover, Digipack, Box Set).
 */
router.post('/bulk-confirm-case-types', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { items } = req.body || {};
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'items must be a non-empty array' });
    }

    const updatedIds: number[] = [];
    await db.transaction(async (trx) => {
      for (const entry of items) {
        const itemId = Number(entry?.id);
        if (!Number.isInteger(itemId) || itemId <= 0) {
          throw new Error(`Invalid item id: ${entry?.id}`);
        }
        if (!isValidCaseType(entry?.case_type)) {
          throw new Error(`Invalid case_type for item ${itemId}: ${entry?.case_type}`);
        }

        const existing = await trx('physical_items').where({ id: itemId }).first();
        if (!existing) continue;

        const updateData: Record<string, any> = {
          case_type: entry.case_type,
          has_slipcover: entry.has_slipcover ? 1 : 0,
          updated_at: trx.fn.now(),
        };

        if (entry.strip_redundant_tags === true && existing.edition_notes) {
          updateData.edition_notes = stripRedundantPackagingTags(existing.edition_notes);
        }

        await trx('physical_items').where({ id: itemId }).update(updateData);
        updatedIds.push(itemId);
      }
    });

    res.json({ updatedCount: updatedIds.length, updatedIds });
  } catch (error: any) {
    console.error('Error bulk confirming case types:', error);
    res.status(400).json({ error: error?.message || 'Failed to bulk confirm case types' });
  }
});

/**
 * GET /api/physical-items/:id
 * Get a specific physical item with its linked media
 */
router.get('/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const isAdmin = isRequestAdmin(req);
    const costPublicSetting = !isAdmin
      ? await db('settings').where({ key: 'cost_public' }).first()
      : null;
    const canSeeCost = isAdmin || costPublicSetting?.value === 'true';

    const physicalItem = await db('physical_items').where('id', id).first();

    if (!physicalItem) {
      return res.status(404).json({ error: 'Physical item not found' });
    }

    if (physicalItem.archived && !isAdmin) {
      return res.status(404).json({ error: 'Physical item not found' });
    }

    // Get linked media
    const linkedMedia = await db('physical_item_media')
      .join('media', 'physical_item_media.media_id', 'media.id')
      .where('physical_item_media.physical_item_id', id)
      .select(
        'physical_item_media.id as link_id',
        'media.*',
        'physical_item_media.disc_number',
        'physical_item_media.formats',
        'physical_item_media.version_notes'
      )
      .orderBy('physical_item_media.disc_number')
      .orderBy('physical_item_media.id');

    // Get shelf placement
    const placement = await db('shelf_placements')
      .leftJoin('shelves', 'shelf_placements.shelf_id', 'shelves.id')
      .leftJoin('shelf_groups', 'shelves.group_id', 'shelf_groups.id')
      .where('shelf_placements.physical_item_id', id)
      .select(
        'shelf_placements.id',
        'shelf_placements.shelf_id',
        'shelf_placements.physical_item_id',
        'shelf_placements.position',
        'shelves.display_name as shelf_display_name',
        'shelf_groups.display_name as group_display_name'
      )
      .first();

    // Fetch series data for linked media
    const mediaIds = linkedMedia.map(m => m.id);
    let mediaSeriesAssociations: any[] = [];
    const seriesDataMap = new Map<number, any>();
    
    if (mediaIds.length > 0 || physicalItem) {
      if (mediaIds.length > 0) {
        mediaSeriesAssociations = await db('movie_series')
          .whereIn('media_id', mediaIds)
          .select('media_id', 'series_id', 'sort_order');
      }
      
      const seriesIds = new Set<number>();
      mediaSeriesAssociations.forEach(assoc => seriesIds.add(assoc.series_id));
      linkedMedia.forEach((m: any) => {
        if (m.primary_series_id) seriesIds.add(m.primary_series_id);
      });
      if (physicalItem.sort_series_id) seriesIds.add(physicalItem.sort_series_id);
      if (physicalItem.primary_series_id) seriesIds.add(physicalItem.primary_series_id);
      
      if (seriesIds.size > 0) {
        const seriesRows = await db('series')
          .whereIn('id', Array.from(seriesIds))
          .select('id', 'name', 'sort_name');
        
        seriesRows.forEach(s => seriesDataMap.set(s.id, s));
      }
    }

    const itemFallbackSeriesId = physicalItem.sort_series_id || physicalItem.primary_series_id;

    // Parse JSON fields
    const media = linkedMedia.map(m => {
      const mediaSeries = mediaSeriesAssociations
        .filter(assoc => assoc.media_id === m.id)
        .map(assoc => seriesDataMap.get(assoc.series_id))
        .filter(Boolean);

      const preferredSeriesId = m.primary_series_id || itemFallbackSeriesId;
      if (preferredSeriesId) {
        const existingIdx = mediaSeries.findIndex((s: any) => s.id === preferredSeriesId);
        if (existingIdx > 0) {
          const [preferred] = mediaSeries.splice(existingIdx, 1);
          mediaSeries.unshift(preferred);
        } else if (existingIdx === -1) {
          const preferred = seriesDataMap.get(preferredSeriesId);
          if (preferred) {
            mediaSeries.unshift(preferred);
          }
        }
      }
      
      return {
        ...m,
        cast: m.cast ? JSON.parse(m.cast) : [],
        genres: m.genres ? JSON.parse(m.genres) : [],
        formats: m.formats ? JSON.parse(m.formats) : [],
        letterboxd_liked: Boolean(m.letterboxd_liked),
        letterboxd_watched: Boolean(m.letterboxd_watched),
        letterboxd_rewatch: Boolean(m.letterboxd_rewatch),
        series: mediaSeries.length > 0 ? mediaSeries : undefined,
      };
    });

    const parsedCustomImages = parseCustomImagesFromRow(
      physicalItem.custom_images,
      physicalItem.custom_image_url
    );
    const result: any = {
      ...physicalItem,
      custom_image_url: parsedCustomImages[0]?.url || physicalItem.custom_image_url || undefined,
      custom_images: parsedCustomImages,
      cost: canSeeCost ? normalizeCost(physicalItem.cost) : undefined,
      notes: isAdmin ? physicalItem.notes : (physicalItem.notes_public ? physicalItem.notes : undefined),
      notes_public: isAdmin ? Boolean(physicalItem.notes_public) : undefined,
      archived: isAdmin ? Boolean(physicalItem.archived) : undefined,
      archive_reason: isAdmin ? (physicalItem.archive_reason || null) : undefined,
      physical_format: JSON.parse(physicalItem.physical_format),
      store_links: physicalItem.store_links ? JSON.parse(physicalItem.store_links) : [],
      thickness_units: physicalItem.thickness_units || 1,
      ...buildCaseMetadataFields(physicalItem, parsedCustomImages, media.length),
      shelf_placement: placement || null,
      media,
    };

    if (!isAdmin) {
      delete result.notes_public;
      delete result.archived;
      delete result.archive_reason;
      if (!canSeeCost) delete result.cost;
    }

    res.json(result);
  } catch (error) {
    console.error('Error fetching physical item:', error);
    res.status(500).json({ error: 'Failed to fetch physical item' });
  }
});

/**
 * POST /api/physical-items
 * Create a new physical item with linked media (protected)
 */
router.post('/', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { 
      name, edition_notes, notes, notes_public, custom_image_url, custom_images, purchase_date, cost,
      barcode, asin,
      media, store_links, sort_name,
      thickness_units, width_mm, height_mm, depth_mm,
      case_type, has_slipcover,
      sort_series_id, // Used for sorting preference
      media_primary_series_id, // When set, adds all media to this series and sets it as their primary
      archived, archive_reason
    } = req.body;

    if (case_type !== undefined && case_type !== null && case_type !== '' && !isValidCaseType(case_type)) {
      return res.status(400).json({ error: `Invalid case_type: ${case_type}` });
    }

    // Validate notes length (max 2000 characters)
    if (notes && typeof notes === 'string' && notes.length > 2000) {
      return res.status(400).json({ error: 'Notes cannot exceed 2000 characters' });
    }

    const isArchived = archived === true || archived === 1;
    const trimmedReason = typeof archive_reason === 'string' ? archive_reason.trim() : '';
    if (isArchived && !trimmedReason) {
      return res.status(400).json({ error: 'Archive reason is required when archiving an item' });
    }
    if (trimmedReason.length > 500) {
      return res.status(400).json({ error: 'Archive reason cannot exceed 500 characters' });
    }

    // Validation function for store links
    const validateStoreLinks = (links: any[]): boolean => {
      if (!Array.isArray(links)) return false;
      
      for (const link of links) {
        if (!link.label || typeof link.label !== 'string' || link.label.trim() === '') {
          return false;
        }
        if (!link.url || typeof link.url !== 'string') {
          return false;
        }
        // URL validation regex
        const urlPattern = /^https?:\/\/.+/i;
        if (!urlPattern.test(link.url)) {
          return false;
        }
      }
      return true;
    };

    // Validate required fields
    if (!name) {
      return res.status(400).json({ error: 'Name is required' });
    }

    // Validate store links if provided
    if (store_links && !validateStoreLinks(store_links)) {
      return res.status(400).json({ error: 'Invalid store links format. Each link must have a label and valid URL.' });
    }

    // Validate media data - support both single object and array
    if (!media) {
      return res.status(400).json({ error: 'Media data is required' });
    }

    // Convert single media object to array for uniform processing
    const mediaArray = Array.isArray(media) ? media : [media];

    if (mediaArray.length === 0) {
      return res.status(400).json({ error: 'At least one media entry is required' });
    }

    const validFormats = ['4K UHD', '3D Blu-ray', 'Blu-ray', 'DVD', 'Digital-HD', 'Digital-SD', 'Digital-UHD', 'LaserDisc', 'VHS'];

    // Start a transaction
    const result = await db.transaction(async (trx) => {
      // Validate sort_series_id if provided
      if (sort_series_id !== undefined && sort_series_id !== null) {
        const seriesExists = await trx('series').where({ id: sort_series_id }).first();
        if (!seriesExists) {
          throw new Error('Sort series not found');
        }
      }
      
      // Validate media_primary_series_id if provided
      if (media_primary_series_id !== undefined && media_primary_series_id !== null) {
        const seriesExists = await trx('series').where({ id: media_primary_series_id }).first();
        if (!seriesExists) {
          throw new Error('Series not found');
        }
      }

      // Normalize edition_notes against existing collection tags for consistent casing
      const existingEditionRows = await trx('physical_items')
        .whereNotNull('edition_notes')
        .select('edition_notes');
      const canonicalTagMap = buildCanonicalEditionTagMap(existingEditionRows);
      const normalizedEditionNotes = normalizeEditionNotes(edition_notes, canonicalTagMap);

      const existingVersionRows = await trx('physical_item_media')
        .whereNotNull('version_notes')
        .select('version_notes');
      const canonicalVersionMap = buildCanonicalVersionTagMap(existingVersionRows);

      // Create physical item first (formats will be calculated after linking media)
      // Calculate sort_name if not provided, but allow user override
      const calculatedSortName = sort_name !== undefined ? sort_name : calculateSortName(name);
      const resolvedImages = resolveCustomImagesForWrite(custom_images, custom_image_url);
      const physicalItemData = {
        name,
        sort_name: calculatedSortName || null,
        physical_format: JSON.stringify([]), // Will be updated after linking media
        edition_notes: normalizedEditionNotes,
        notes: notes || null,
        notes_public: notes_public === true ? 1 : 0, // SQLite boolean
        archived: isArchived ? 1 : 0,
        archive_reason: isArchived ? trimmedReason : null,
        custom_image_url: resolvedImages.custom_image_url,
        custom_images: resolvedImages.custom_images,
        purchase_date,
        cost: normalizeCost(cost),
        barcode: normalizeBarcode(barcode),
        asin: normalizeAsin(asin) || extractAsinFromStoreLinks(store_links),
        thickness_units: Math.max(1, parseInt(thickness_units) || 1),
        width_mm: parsePositiveMmOrNull(width_mm),
        height_mm: parsePositiveMmOrNull(height_mm),
        depth_mm: parsePositiveMmOrNull(depth_mm),
        case_type: isValidCaseType(case_type) ? case_type : null,
        has_slipcover: parseNullableBoolean(has_slipcover),
        store_links: store_links ? JSON.stringify(store_links) : null,
        sort_series_id: sort_series_id || null,
      };

      const [physicalItemId] = await trx('physical_items').insert(physicalItemData);

      // Process each media entry
      const allFormats = new Set<string>();
      
      for (const mediaItem of mediaArray) {
        let mediaId: number;
        
        if (mediaItem.id) {
          // Use existing media entry
          mediaId = mediaItem.id;
        } else {
          // Create new media entry
          if (!mediaItem.title) {
            throw new Error('Media title is required');
          }

          const mediaData: any = {
            title: mediaItem.title,
            original_title: mediaItem.original_title || null,
            original_language: mediaItem.original_language || null,
            tmdb_id: mediaItem.tmdb_id,
            synopsis: mediaItem.synopsis,
            cover_art_url: mediaItem.cover_art_url,
            release_date: mediaItem.release_date,
            director: mediaItem.director,
            cast: mediaItem.cast ? JSON.stringify(mediaItem.cast) : null,
            media_type: mediaItem.media_type || 'movie',
            tv_show_tmdb_id: mediaItem.tv_show_tmdb_id || null,
            tv_show_name: mediaItem.tv_show_name || null,
            season_number: mediaItem.season_number != null ? mediaItem.season_number : null,
            episode_count: mediaItem.episode_count != null ? mediaItem.episode_count : null,
          };

          if (mediaItem.genres) {
            mediaData.genres = typeof mediaItem.genres === 'string' ? mediaItem.genres : JSON.stringify(mediaItem.genres);
          }

          const [newMediaId] = await trx('media').insert(mediaData);
          mediaId = newMediaId;
        }

        // Validate and process formats for this media item
        let mediaFormats: string[] = [];
        if (mediaItem.formats && Array.isArray(mediaItem.formats)) {
          mediaFormats = mediaItem.formats;
        } else if (mediaItem.format) {
          mediaFormats = [mediaItem.format];
        } else {
          // Default to Blu-ray if no format specified
          mediaFormats = ['Blu-ray'];
        }

        // Validate formats
        for (const format of mediaFormats) {
          if (!validFormats.includes(format)) {
            throw new Error(`Invalid format: ${format}. Must be one of: ${validFormats.join(', ')}`);
          }
          allFormats.add(format);
        }

        // Link physical item to media with formats and optional version_notes
        const normalizedVersion = normalizeVersionNotes(mediaItem.version_notes, canonicalVersionMap);
        await trx('physical_item_media').insert({
          physical_item_id: physicalItemId,
          media_id: mediaId,
          disc_number: mediaItem.disc_number,
          formats: JSON.stringify(mediaFormats),
          version_notes: normalizedVersion,
        });
      }

      // Update physical item with calculated formats
      await trx('physical_items')
        .where('id', physicalItemId)
        .update({
          physical_format: JSON.stringify(Array.from(allFormats).sort())
        });

      // Handle media_primary_series_id: add all media to series and set as their primary
      if (media_primary_series_id !== undefined && media_primary_series_id !== null) {
        // Get all media IDs that were just linked
        const linkedMediaIds = await trx('physical_item_media')
          .where('physical_item_id', physicalItemId)
          .select('media_id');
        
        for (const { media_id: mediaId } of linkedMediaIds) {
          // Add to series if not already there
          const existingAssoc = await trx('movie_series')
            .where({ media_id: mediaId, series_id: media_primary_series_id })
            .first();
          
          if (!existingAssoc) {
            await trx('movie_series').insert({
              media_id: mediaId,
              series_id: media_primary_series_id,
              auto_sort: true,
            });
          }
          
          // Set this as the primary series for the media
          await trx('media')
            .where({ id: mediaId })
            .update({ 
              primary_series_id: media_primary_series_id,
              updated_at: trx.fn.now()
            });
        }
      }

      // Fetch the created physical item with media
      const createdItem = await trx('physical_items').where('id', physicalItemId).first();
      const linkedMedia = await trx('physical_item_media')
        .join('media', 'physical_item_media.media_id', 'media.id')
        .where('physical_item_media.physical_item_id', physicalItemId)
        .select('physical_item_media.id as link_id', 'media.*', 'physical_item_media.disc_number', 'physical_item_media.formats', 'physical_item_media.version_notes')
        .orderBy('physical_item_media.disc_number')
        .orderBy('physical_item_media.id');

      const createdCustomImages = parseCustomImagesFromRow(
        createdItem.custom_images,
        createdItem.custom_image_url
      );
      return {
        ...createdItem,
        custom_image_url: createdCustomImages[0]?.url || createdItem.custom_image_url || undefined,
        custom_images: createdCustomImages,
        cost: normalizeCost(createdItem.cost),
        archived: Boolean(createdItem.archived),
        archive_reason: createdItem.archive_reason || null,
        physical_format: JSON.parse(createdItem.physical_format),
        media: linkedMedia.map(m => ({
          ...m,
          cast: m.cast ? JSON.parse(m.cast) : [],
          formats: m.formats ? JSON.parse(m.formats) : [],
        })),
      };
    });

    // Fire-and-forget: extract spine colors from cover art if not set
    if (!result.spine_color) {
      const coverUrl = result.custom_image_url || result.media?.[0]?.cover_art_url;
      if (coverUrl) {
        extractSpineColors(coverUrl, result.name).then(async (colors) => {
          try {
            await db('physical_items').where('id', result.id).update({
              spine_color: colors.dominant,
              spine_color_accent: colors.accent,
            });
          } catch (e) {
            console.warn('Failed to save extracted spine colors:', e);
          }
        }).catch(() => { /* silently ignore */ });
      }
    }

    // Reconcile any Letterboxd cache entries for newly created media
    letterboxdService.reconcileMediaWithCache().catch(() => { /* silently ignore */ });

    await recordItemAddedEvent({
      physicalItemId: result.id,
      name: result.name,
      purchaseDate: result.purchase_date || null,
      archived: Boolean(result.archived),
      archiveReason: result.archive_reason || null,
    });

    res.status(201).json(result);
  } catch (error: any) {
    console.error('Error creating physical item:', error);
    res.status(500).json({ error: 'Failed to create physical item' });
  }
});

/**
 * PUT /api/physical-items/:id
 * Update a physical item (protected)
 */
router.put('/:id', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const {
      name, physical_format, edition_notes, notes, notes_public,
      custom_image_url, custom_images, purchase_date, cost, barcode, asin, store_links, sort_name,
      thickness_units, width_mm, height_mm, depth_mm,
      case_type, has_slipcover,
      spine_color, spine_color_accent, case_color, spine_display,
      sort_series_id, // Used for sorting preference
      media_primary_series_id, // When set, adds all media to this series and sets it as their primary
      archived, archive_reason
    } = req.body;

    // Validate notes length (max 2000 characters)
    if (notes !== undefined && notes !== null && typeof notes === 'string' && notes.length > 2000) {
      return res.status(400).json({ error: 'Notes cannot exceed 2000 characters' });
    }

    // Validate hex colors and spine display mode
    const isValidHexColor = (v: any) => v === null || v === '' || (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v));
    for (const [field, value] of [['spine_color', spine_color], ['spine_color_accent', spine_color_accent], ['case_color', case_color]] as const) {
      if (value !== undefined && !isValidHexColor(value)) {
        return res.status(400).json({ error: `${field} must be a hex color like #1a3c5e` });
      }
    }
    if (spine_display !== undefined && spine_display !== null && spine_display !== 'color' && spine_display !== 'photo') {
      return res.status(400).json({ error: "spine_display must be 'color', 'photo', or null" });
    }
    if (case_type !== undefined && case_type !== null && case_type !== '' && !isValidCaseType(case_type)) {
      return res.status(400).json({ error: `Invalid case_type: ${case_type}` });
    }

    // Check if physical item exists
    const existingItem = await db('physical_items').where('id', id).first();
    if (!existingItem) {
      return res.status(404).json({ error: 'Physical item not found' });
    }

    const nextArchived = archived !== undefined ? (archived === true || archived === 1) : Boolean(existingItem.archived);
    const nextReasonRaw = archive_reason !== undefined ? archive_reason : existingItem.archive_reason;
    const nextReasonTrimmed = typeof nextReasonRaw === 'string' ? nextReasonRaw.trim() : '';

    if (nextArchived && !nextReasonTrimmed) {
      return res.status(400).json({ error: 'Archive reason is required when archiving an item' });
    }
    if (nextReasonTrimmed.length > 500) {
      return res.status(400).json({ error: 'Archive reason cannot exceed 500 characters' });
    }

    // Handle media_primary_series_id: add all media to series and set as their primary
    if (media_primary_series_id !== undefined && media_primary_series_id !== null) {
      const seriesExists = await db('series').where({ id: media_primary_series_id }).first();
      if (!seriesExists) {
        return res.status(400).json({ error: 'Series not found' });
      }
      
      // Get all media IDs linked to this physical item
      const linkedMedia = await db('physical_item_media')
        .where('physical_item_id', id)
        .select('media_id');
      
      const mediaIds = linkedMedia.map((m: any) => m.media_id);
      
      if (mediaIds.length > 0) {
        // For each media, add to the series if not already there
        for (const mediaId of mediaIds) {
          const existingAssoc = await db('movie_series')
            .where({ media_id: mediaId, series_id: media_primary_series_id })
            .first();
          
          if (!existingAssoc) {
            await db('movie_series').insert({
              media_id: mediaId,
              series_id: media_primary_series_id,
              auto_sort: true,
            });
          }
          
          // Set this as the primary series for the media
          await db('media')
            .where({ id: mediaId })
            .update({ 
              primary_series_id: media_primary_series_id,
              updated_at: db.fn.now()
            });
        }
      }
    }

    // Validate sort_series_id if provided (just check series exists)
    if (sort_series_id !== undefined && sort_series_id !== null) {
      const seriesExists = await db('series').where({ id: sort_series_id }).first();
      if (!seriesExists) {
        return res.status(400).json({ error: 'Sort series not found' });
      }
    }

    // Prepare update data
    const updateData: any = {};

    if (name !== undefined) updateData.name = name;
    if (edition_notes !== undefined) {
      const existingEditionRows = await db('physical_items')
        .whereNot('id', id)
        .whereNotNull('edition_notes')
        .select('edition_notes');
      const canonicalTagMap = buildCanonicalEditionTagMap(existingEditionRows);
      updateData.edition_notes = normalizeEditionNotes(edition_notes, canonicalTagMap);
    }
    if (notes !== undefined) updateData.notes = notes || null;
    if (notes_public !== undefined) updateData.notes_public = notes_public === true ? 1 : 0; // SQLite boolean
    if (archived !== undefined || archive_reason !== undefined) {
      updateData.archived = nextArchived ? 1 : 0;
      updateData.archive_reason = nextArchived ? nextReasonTrimmed : null;
    }
    if (custom_images !== undefined || custom_image_url !== undefined) {
      const resolvedImages = resolveCustomImagesForWrite(
        custom_images,
        custom_image_url,
        existingItem
      );
      updateData.custom_image_url = resolvedImages.custom_image_url;
      updateData.custom_images = resolvedImages.custom_images;
    }
    if (purchase_date !== undefined) updateData.purchase_date = purchase_date;
    if (cost !== undefined) updateData.cost = normalizeCost(cost);
    if (barcode !== undefined) updateData.barcode = normalizeBarcode(barcode);
    if (asin !== undefined) {
      updateData.asin = normalizeAsin(asin);
    } else if (!existingItem.asin && store_links) {
      const extracted = extractAsinFromStoreLinks(store_links);
      if (extracted) updateData.asin = extracted;
    }
    if (thickness_units !== undefined) updateData.thickness_units = Math.max(1, parseInt(thickness_units) || 1);
    if (spine_color !== undefined) updateData.spine_color = spine_color || null;
    if (spine_color_accent !== undefined) updateData.spine_color_accent = spine_color_accent || null;
    if (case_color !== undefined) updateData.case_color = case_color || null;
    if (spine_display !== undefined) updateData.spine_display = spine_display || null;
    if (width_mm !== undefined) updateData.width_mm = parsePositiveMmOrNull(width_mm);
    if (height_mm !== undefined) updateData.height_mm = parsePositiveMmOrNull(height_mm);
    if (depth_mm !== undefined) updateData.depth_mm = parsePositiveMmOrNull(depth_mm);
    if (case_type !== undefined) updateData.case_type = isValidCaseType(case_type) ? case_type : null;
    if (has_slipcover !== undefined) updateData.has_slipcover = parseNullableBoolean(has_slipcover);
    if (sort_series_id !== undefined) updateData.sort_series_id = sort_series_id || null;
    
    // Handle sort_name: if explicitly provided, use it; otherwise recalculate if name changed
    if (sort_name !== undefined) {
      updateData.sort_name = sort_name || null;
    } else if (name !== undefined) {
      // Name is being updated, recalculate sort_name
      updateData.sort_name = calculateSortName(name) || null;
    }
    if (store_links !== undefined) {
      // Validate store links if provided
      if (store_links !== null && store_links !== undefined) {
        const validateStoreLinks = (links: any[]): boolean => {
          if (!Array.isArray(links)) return false;
          
          for (const link of links) {
            if (!link.label || typeof link.label !== 'string' || link.label.trim() === '') {
              return false;
            }
            if (!link.url || typeof link.url !== 'string') {
              return false;
            }
            // URL validation regex
            const urlPattern = /^https?:\/\/.+/i;
            if (!urlPattern.test(link.url)) {
              return false;
            }
          }
          return true;
        };

        if (!validateStoreLinks(store_links)) {
          return res.status(400).json({ error: 'Invalid store links format. Each link must have a label and valid URL.' });
        }
      }
      updateData.store_links = store_links ? JSON.stringify(store_links) : null;
    }

    // Handle physical_format
    if (physical_format !== undefined) {
      let formatArray: string[];
      if (Array.isArray(physical_format)) {
        formatArray = physical_format;
      } else if (typeof physical_format === 'string') {
        formatArray = [physical_format];
      } else {
        return res.status(400).json({ error: 'physical_format must be a string or array' });
      }

      const validFormats = ['4K UHD', '3D Blu-ray', 'Blu-ray', 'DVD', 'Digital-HD', 'Digital-SD', 'Digital-UHD', 'LaserDisc', 'VHS'];
      for (const format of formatArray) {
        if (!validFormats.includes(format)) {
          return res.status(400).json({ 
            error: `Invalid physical format: ${format}. Must be one of: ${validFormats.join(', ')}` 
          });
        }
      }

      if (formatArray.length === 0) {
        return res.status(400).json({ error: 'At least one physical format is required' });
      }

      updateData.physical_format = JSON.stringify(formatArray);
    }

    // Update physical item
    await db('physical_items').where('id', id).update(updateData);

    // If item is archived, remove any physical shelf placement
    if (nextArchived) {
      await db('shelf_placements').where('physical_item_id', id).delete();
    }

    await syncItemUpdatedEventFields({
      physicalItemId: Number(id),
      name: name !== undefined ? name : undefined,
      purchaseDate: purchase_date !== undefined ? purchase_date : undefined,
      wasArchived: Boolean(existingItem.archived),
      isArchived: nextArchived,
      archiveReason:
        archived !== undefined || archive_reason !== undefined
          ? nextArchived
            ? nextReasonTrimmed
            : null
          : undefined,
    });

    // Fetch updated physical item with media
    const updatedItem = await db('physical_items').where('id', id).first();
    const linkedMedia = await db('physical_item_media')
      .join('media', 'physical_item_media.media_id', 'media.id')
      .where('physical_item_media.physical_item_id', id)
      .select('physical_item_media.id as link_id', 'media.*', 'physical_item_media.disc_number', 'physical_item_media.formats', 'physical_item_media.version_notes')
      .orderBy('physical_item_media.disc_number')
      .orderBy('physical_item_media.id');

    const updatedCustomImages = parseCustomImagesFromRow(
      updatedItem.custom_images,
      updatedItem.custom_image_url
    );
    const result: PhysicalItemWithMedia = {
      ...updatedItem,
      custom_image_url: updatedCustomImages[0]?.url || updatedItem.custom_image_url || undefined,
      custom_images: updatedCustomImages,
      cost: normalizeCost(updatedItem.cost),
      archived: Boolean(updatedItem.archived),
      archive_reason: updatedItem.archive_reason || null,
      physical_format: JSON.parse(updatedItem.physical_format),
      store_links: updatedItem.store_links ? JSON.parse(updatedItem.store_links) : [],
      media: linkedMedia.map(m => ({
        ...m,
        cast: m.cast ? JSON.parse(m.cast) : [],
        formats: m.formats ? JSON.parse(m.formats) : [],
      })),
    };

    // Re-extract spine colors when primary custom_image_url changes
    if (
      (custom_images !== undefined || custom_image_url !== undefined) &&
      result.custom_image_url !== existingItem.custom_image_url
    ) {
      const coverUrl = result.custom_image_url || result.media?.[0]?.cover_art_url;
      if (coverUrl) {
        extractSpineColors(coverUrl, result.name).then(async (colors) => {
          try {
            await db('physical_items').where('id', id).update({
              spine_color: colors.dominant,
              spine_color_accent: colors.accent,
            });
          } catch (e) {
            console.warn('Failed to save extracted spine colors:', e);
          }
        }).catch(() => { /* silently ignore */ });
      }
    }

    res.json(result);
  } catch (error) {
    console.error('Error updating physical item:', error);
    res.status(500).json({ error: 'Failed to update physical item' });
  }
});

/**
 * DELETE /api/physical-items/:id
 * Delete a physical item (protected)
 * Note: This deletes the physical item and its links, but keeps the media entry
 */
router.delete('/:id', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    // Check if physical item exists
    const existingItem = await db('physical_items').where('id', id).first();
    if (!existingItem) {
      return res.status(404).json({ error: 'Physical item not found' });
    }

    await removeEventsForPhysicalItem(Number(id));

    // Delete physical item (CASCADE will delete links automatically)
    await db('physical_items').where('id', id).delete();

    res.json({ message: 'Physical item deleted successfully' });
  } catch (error) {
    console.error('Error deleting physical item:', error);
    res.status(500).json({ error: 'Failed to delete physical item' });
  }
});

/**
 * POST /api/physical-items/:id/media
 * Add a media link to an existing physical item (protected)
 */
router.post('/:id/media', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { media } = req.body;

    // Check if physical item exists
    const existingItem = await db('physical_items').where('id', id).first();
    if (!existingItem) {
      return res.status(404).json({ error: 'Physical item not found' });
    }

    // Validate media data
    if (!media || typeof media !== 'object') {
      return res.status(400).json({ error: 'Media data is required' });
    }

    // Validate formats
    let mediaFormats: string[] = [];
    if (media.formats && Array.isArray(media.formats)) {
      mediaFormats = media.formats;
    } else if (media.format) {
      mediaFormats = [media.format];
    } else {
      mediaFormats = ['Blu-ray']; // Default
    }

    const validFormats = ['4K UHD', '3D Blu-ray', 'Blu-ray', 'DVD', 'Digital-HD', 'Digital-SD', 'Digital-UHD', 'LaserDisc', 'VHS'];
    for (const format of mediaFormats) {
      if (!validFormats.includes(format)) {
        return res.status(400).json({ 
          error: `Invalid format: ${format}. Must be one of: ${validFormats.join(', ')}` 
        });
      }
    }

    await db.transaction(async (trx) => {
      let mediaId: number;

      if (media.id) {
        // Use existing media entry (multiple entries for the same movie on one item are allowed for different versions/discs)
        mediaId = media.id;
      } else {
        // Create new media entry
        if (!media.title) {
          throw new Error('Media title is required');
        }

        const mediaData: any = {
          title: media.title,
          original_title: media.original_title || null,
          original_language: media.original_language || null,
          tmdb_id: media.tmdb_id,
          synopsis: media.synopsis,
          cover_art_url: media.cover_art_url,
          release_date: media.release_date,
          director: media.director,
          cast: media.cast ? JSON.stringify(media.cast) : null,
          media_type: media.media_type || 'movie',
          tv_show_tmdb_id: media.tv_show_tmdb_id || null,
          tv_show_name: media.tv_show_name || null,
          season_number: media.season_number != null ? media.season_number : null,
          episode_count: media.episode_count != null ? media.episode_count : null,
        };

        if (media.genres) {
          mediaData.genres = typeof media.genres === 'string' ? media.genres : JSON.stringify(media.genres);
        }

        const [newMediaId] = await trx('media').insert(mediaData);
        mediaId = newMediaId;
      }

      const existingVersionRows = await trx('physical_item_media')
        .whereNotNull('version_notes')
        .select('version_notes');
      const canonicalVersionMap = buildCanonicalVersionTagMap(existingVersionRows);
      const normalizedVersion = normalizeVersionNotes(media.version_notes, canonicalVersionMap);

      // Create link with formats and optional version_notes
      await trx('physical_item_media').insert({
        physical_item_id: id,
        media_id: mediaId,
        disc_number: media.disc_number,
        formats: JSON.stringify(mediaFormats),
        version_notes: normalizedVersion,
      });

      // Recalculate physical item formats
      const allLinkedMedia = await trx('physical_item_media')
        .where('physical_item_id', id)
        .select('formats');
      
      const allFormats = new Set<string>();
      for (const link of allLinkedMedia) {
        if (link.formats) {
          const formats = JSON.parse(link.formats);
          formats.forEach((f: string) => allFormats.add(f));
        }
      }

      await trx('physical_items')
        .where('id', id)
        .update({
          physical_format: JSON.stringify(Array.from(allFormats).sort())
        });
    });

    // Fetch updated physical item with all media
    const updatedItem = await db('physical_items').where('id', id).first();
    const linkedMedia = await db('physical_item_media')
      .join('media', 'physical_item_media.media_id', 'media.id')
      .where('physical_item_media.physical_item_id', id)
      .select('physical_item_media.id as link_id', 'media.*', 'physical_item_media.disc_number', 'physical_item_media.formats', 'physical_item_media.version_notes')
      .orderBy('physical_item_media.disc_number')
      .orderBy('physical_item_media.id');

    const result: PhysicalItemWithMedia = {
      ...updatedItem,
      physical_format: JSON.parse(updatedItem.physical_format),
      media: linkedMedia.map(m => ({
        ...m,
        cast: m.cast ? JSON.parse(m.cast) : [],
        formats: m.formats ? JSON.parse(m.formats) : [],
      })),
    };

    res.json(result);
  } catch (error: any) {
    console.error('Error adding media link:', error);
    res.status(500).json({ error: error.message || 'Failed to add media link' });
  }
});

/**
 * DELETE /api/physical-items/:id/media/:mediaId
 * Remove a media link from a physical item (protected)
 */
router.delete('/:id/media/:mediaId', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { id, mediaId } = req.params;
    const linkId = req.query.linkId ? parseInt(String(req.query.linkId), 10) : undefined;

    // Check if physical item exists
    const existingItem = await db('physical_items').where('id', id).first();
    if (!existingItem) {
      return res.status(404).json({ error: 'Physical item not found' });
    }

    // Check if link exists
    const linkWhere = linkId && !isNaN(linkId)
      ? { id: linkId, physical_item_id: id }
      : { physical_item_id: id, media_id: mediaId };

    const existingLink = await db('physical_item_media')
      .where(linkWhere)
      .first();

    if (!existingLink) {
      return res.status(404).json({ error: 'Media link not found' });
    }

    // Check if this is the last media link
    const linkCount = await db('physical_item_media')
      .where('physical_item_id', id)
      .count('* as count')
      .first();

    if (linkCount && parseInt(linkCount.count as string) <= 1) {
      return res.status(400).json({ error: 'Cannot remove the last media link from a physical item' });
    }

    // Delete the specific link row
    await db('physical_item_media')
      .where({ id: existingLink.id })
      .delete();

    // Fetch updated physical item with all media
    const updatedItem = await db('physical_items').where('id', id).first();
    const linkedMedia = await db('physical_item_media')
      .join('media', 'physical_item_media.media_id', 'media.id')
      .where('physical_item_media.physical_item_id', id)
      .select('physical_item_media.id as link_id', 'media.*', 'physical_item_media.disc_number', 'physical_item_media.formats', 'physical_item_media.version_notes')
      .orderBy('physical_item_media.disc_number')
      .orderBy('physical_item_media.id');

    const result: PhysicalItemWithMedia = {
      ...updatedItem,
      physical_format: JSON.parse(updatedItem.physical_format),
      media: linkedMedia.map(m => ({
        ...m,
        cast: m.cast ? JSON.parse(m.cast) : [],
        formats: m.formats ? JSON.parse(m.formats) : [],
      })),
    };

    res.json(result);
  } catch (error) {
    console.error('Error removing media link:', error);
    res.status(500).json({ error: 'Failed to remove media link' });
  }
});

/**
 * POST /api/physical-items/bulk
 * Create multiple physical items (protected)
 */
router.post('/bulk', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { items } = req.body;

    if (!items || !Array.isArray(items)) {
      return res.status(400).json({ error: 'items must be an array' });
    }

    if (items.length === 0) {
      return res.status(400).json({ error: 'At least one item is required' });
    }

    if (items.length > 200) {
      return res.status(400).json({ error: 'Maximum 200 items allowed per request' });
    }

    const results = await Promise.allSettled(
      items.map(async (item: any) => {
        return db.transaction(async (trx) => {
          // Validate required fields
          if (!item.name || !item.physical_format || !item.media) {
            throw new Error('Name, physical_format, and media are required');
          }

          // Validate physical_format
          let formatArray: string[];
          if (Array.isArray(item.physical_format)) {
            formatArray = item.physical_format;
          } else if (typeof item.physical_format === 'string') {
            formatArray = [item.physical_format];
          } else {
            throw new Error('physical_format must be a string or array');
          }

          const validFormats = ['4K UHD', '3D Blu-ray', 'Blu-ray', 'DVD', 'Digital-HD', 'Digital-SD', 'Digital-UHD', 'LaserDisc', 'VHS'];
          for (const format of formatArray) {
            if (!validFormats.includes(format)) {
              throw new Error(`Invalid physical format: ${format}`);
            }
          }

          if (formatArray.length === 0) {
            throw new Error('At least one physical format is required');
          }

          // Support both a single media object (legacy BulkAddForm) and an array of media entries (box sets / multi-season TV)
          const mediaEntries: any[] = Array.isArray(item.media) ? item.media : [item.media];
          if (mediaEntries.length === 0) {
            throw new Error('At least one media entry is required');
          }

          const existingEditionRows = await trx('physical_items')
            .whereNotNull('edition_notes')
            .select('edition_notes');
          const canonicalTagMap = buildCanonicalEditionTagMap(existingEditionRows);

          // Create physical item
          // Calculate sort_name if not provided, but allow user override
          const calculatedSortName = item.sort_name !== undefined ? item.sort_name : calculateSortName(item.name);
          const resolvedBulkImages = resolveCustomImagesForWrite(
            item.custom_images,
            item.custom_image_url
          );
          const physicalItemData = {
            name: item.name,
            sort_name: calculatedSortName || null,
            physical_format: JSON.stringify(formatArray),
            edition_notes: normalizeEditionNotes(item.edition_notes, canonicalTagMap),
            custom_image_url: resolvedBulkImages.custom_image_url,
            custom_images: resolvedBulkImages.custom_images,
            purchase_date: item.purchase_date,
            cost: normalizeCost(item.cost),
            barcode: normalizeBarcode(item.barcode),
            asin: normalizeAsin(item.asin) || extractAsinFromStoreLinks(item.store_links),
          };

          const [physicalItemId] = await trx('physical_items').insert(physicalItemData);

          // Link physical item to each media entry with formats
          const existingVersionRows = await trx('physical_item_media')
            .whereNotNull('version_notes')
            .select('version_notes');
          const canonicalVersionMap = buildCanonicalVersionTagMap(existingVersionRows);

          for (const mediaEntry of mediaEntries) {
            let mediaId: number;

            if (mediaEntry.id) {
              mediaId = mediaEntry.id;
            } else {
              if (!mediaEntry.title) {
                throw new Error('Media title is required');
              }

              const mediaType = mediaEntry.media_type || 'movie';
              let existingMedia: any = null;
              if (mediaType === 'tv_season' && mediaEntry.tv_show_tmdb_id && mediaEntry.season_number != null) {
                existingMedia = await trx('media')
                  .where({
                    media_type: 'tv_season',
                    tv_show_tmdb_id: mediaEntry.tv_show_tmdb_id,
                    season_number: mediaEntry.season_number,
                  })
                  .first();
              } else if (mediaType === 'movie' && mediaEntry.tmdb_id) {
                existingMedia = await trx('media')
                  .where({
                    media_type: 'movie',
                    tmdb_id: mediaEntry.tmdb_id,
                  })
                  .first();
              }

              if (existingMedia) {
                mediaId = existingMedia.id;
              } else {
                const mediaData: any = {
                  title: mediaEntry.title,
                  original_title: mediaEntry.original_title || null,
                  original_language: mediaEntry.original_language || null,
                  tmdb_id: mediaEntry.tmdb_id,
                  synopsis: mediaEntry.synopsis,
                  cover_art_url: mediaEntry.cover_art_url,
                  release_date: mediaEntry.release_date,
                  director: mediaEntry.director,
                  cast: mediaEntry.cast ? JSON.stringify(mediaEntry.cast) : null,
                  media_type: mediaType,
                  tv_show_tmdb_id: mediaEntry.tv_show_tmdb_id || null,
                  tv_show_name: mediaEntry.tv_show_name || null,
                  season_number: mediaEntry.season_number != null ? mediaEntry.season_number : null,
                  episode_count: mediaEntry.episode_count != null ? mediaEntry.episode_count : null,
                };

                if (mediaEntry.genres) {
                  mediaData.genres =
                    typeof mediaEntry.genres === 'string'
                      ? mediaEntry.genres
                      : JSON.stringify(mediaEntry.genres);
                }

                const [newMediaId] = await trx('media').insert(mediaData);
                mediaId = newMediaId;
              }
            }

            const entryFormats =
              Array.isArray(mediaEntry.formats) && mediaEntry.formats.length > 0
                ? mediaEntry.formats
                : formatArray;
            for (const f of entryFormats) {
              if (!validFormats.includes(f)) {
                throw new Error(`Invalid physical format: ${f}`);
              }
            }

            await trx('physical_item_media').insert({
              physical_item_id: physicalItemId,
              media_id: mediaId,
              disc_number: mediaEntry.disc_number,
              formats: JSON.stringify(entryFormats),
              version_notes: normalizeVersionNotes(mediaEntry.version_notes, canonicalVersionMap),
            });
          }

          // Fetch created item with media
          const createdItem = await trx('physical_items').where('id', physicalItemId).first();
          const linkedMedia = await trx('physical_item_media')
            .join('media', 'physical_item_media.media_id', 'media.id')
            .where('physical_item_media.physical_item_id', physicalItemId)
            .select('physical_item_media.id as link_id', 'media.*', 'physical_item_media.disc_number', 'physical_item_media.formats', 'physical_item_media.version_notes')
            .orderBy('physical_item_media.disc_number')
            .orderBy('physical_item_media.id');

          return {
            success: true,
            physicalItem: {
              ...createdItem,
              physical_format: JSON.parse(createdItem.physical_format),
              media: linkedMedia.map(m => ({
                ...m,
                cast: m.cast ? JSON.parse(m.cast) : [],
              })),
            },
            originalName: item.name,
          };
        });
      })
    );

    const successful: any[] = [];
    const failed: any[] = [];

    results.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        successful.push(result.value);
      } else {
        failed.push({
          originalName: items[index].name,
          error: result.reason.message,
        });
      }
    });

    letterboxdService.reconcileMediaWithCache().catch(() => { /* silently ignore */ });

    if (successful.length > 0) {
      await recordBulkItemsAddedEvents(
        successful.map((entry: any) => ({
          physicalItemId: entry.physicalItem.id,
          name: entry.physicalItem.name,
          purchaseDate: entry.physicalItem.purchase_date || null,
        }))
      );
    }

    res.status(201).json({
      successful,
      failed,
      summary: {
        total: items.length,
        successful: successful.length,
        failed: failed.length,
      },
    });
  } catch (error) {
    console.error('Error creating bulk physical items:', error);
    res.status(500).json({ error: 'Failed to create physical items' });
  }
});

/**
 * PUT /api/physical-items/:id/media/:mediaId/formats
 * Update formats and/or version_notes for a specific movie in a physical item (protected)
 */
router.put('/:id/media/:mediaId/formats', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { id, mediaId } = req.params;
    const { formats, version_notes, link_id } = req.body;
    const targetLinkId = link_id ? parseInt(String(link_id), 10) : (req.query.linkId ? parseInt(String(req.query.linkId), 10) : undefined);

    // Validate input
    if (!formats || !Array.isArray(formats) || formats.length === 0) {
      return res.status(400).json({ error: 'Formats array is required and must contain at least one format' });
    }

    // Validate formats
    const validFormats = ['4K UHD', '3D Blu-ray', 'Blu-ray', 'DVD', 'Digital-HD', 'Digital-SD', 'Digital-UHD', 'LaserDisc', 'VHS'];
    for (const format of formats) {
      if (!validFormats.includes(format)) {
        return res.status(400).json({ 
          error: `Invalid format: ${format}. Must be one of: ${validFormats.join(', ')}` 
        });
      }
    }

    // Check if physical item exists
    const existingItem = await db('physical_items').where('id', id).first();
    if (!existingItem) {
      return res.status(404).json({ error: 'Physical item not found' });
    }

    const linkWhere = targetLinkId && !isNaN(targetLinkId)
      ? { id: targetLinkId, physical_item_id: id }
      : { physical_item_id: id, media_id: mediaId };

    // Check if media link exists
    const existingLink = await db('physical_item_media')
      .where(linkWhere)
      .first();

    if (!existingLink) {
      return res.status(404).json({ error: 'Media link not found' });
    }

    // Update formats and version_notes in transaction
    await db.transaction(async (trx) => {
      const linkUpdate: Record<string, any> = {
        formats: JSON.stringify(formats),
      };

      if (version_notes !== undefined) {
        const existingVersionRows = await trx('physical_item_media')
          .whereNot('id', existingLink.id)
          .whereNotNull('version_notes')
          .select('version_notes');
        const canonicalVersionMap = buildCanonicalVersionTagMap(existingVersionRows);
        linkUpdate.version_notes = normalizeVersionNotes(version_notes, canonicalVersionMap);
      }

      // Update the formats and version_notes for this specific movie link
      await trx('physical_item_media')
        .where({ id: existingLink.id })
        .update(linkUpdate);

      // Recalculate physical item formats based on all linked media
      const allLinkedMedia = await trx('physical_item_media')
        .where('physical_item_id', id)
        .select('formats');
      
      const allFormats = new Set<string>();
      for (const link of allLinkedMedia) {
        if (link.formats) {
          const linkFormats = JSON.parse(link.formats);
          linkFormats.forEach((f: string) => allFormats.add(f));
        }
      }

      // Update the parent physical item's format field
      await trx('physical_items')
        .where('id', id)
        .update({
          physical_format: JSON.stringify(Array.from(allFormats).sort())
        });
    });

    // Fetch updated physical item with all media
    const updatedItem = await db('physical_items').where('id', id).first();
    const linkedMedia = await db('physical_item_media')
      .join('media', 'physical_item_media.media_id', 'media.id')
      .where('physical_item_media.physical_item_id', id)
      .select('physical_item_media.id as link_id', 'media.*', 'physical_item_media.disc_number', 'physical_item_media.formats', 'physical_item_media.version_notes')
      .orderBy('physical_item_media.disc_number')
      .orderBy('physical_item_media.id');

    const result: PhysicalItemWithMedia = {
      ...updatedItem,
      physical_format: JSON.parse(updatedItem.physical_format),
      store_links: updatedItem.store_links ? JSON.parse(updatedItem.store_links) : [],
      media: linkedMedia.map(m => ({
        ...m,
        cast: m.cast ? JSON.parse(m.cast) : [],
        formats: m.formats ? JSON.parse(m.formats) : [],
      })),
    };

    res.json(result);
  } catch (error) {
    console.error('Error updating movie formats:', error);
    res.status(500).json({ error: 'Failed to update movie formats' });
  }
});

/**
 * PATCH /api/physical-items/:id/spine-colors
 * Update spine colors for a physical item (protected)
 */
router.patch('/:id/spine-colors', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { spine_color, spine_color_accent, case_color, spine_display, auto_detect } = req.body;

    const existingItem = await db('physical_items').where('id', id).first();
    if (!existingItem) {
      return res.status(404).json({ error: 'Physical item not found' });
    }

    if (auto_detect) {
      // Auto-detect colors from cover art
      const linkedMedia = await db('physical_item_media')
        .join('media', 'physical_item_media.media_id', 'media.id')
        .where('physical_item_media.physical_item_id', id)
        .select('media.cover_art_url')
        .orderBy('physical_item_media.disc_number', 'asc')
        .first();

      const coverUrl = existingItem.custom_image_url || linkedMedia?.cover_art_url;
      if (coverUrl) {
        const colors = await extractSpineColors(coverUrl, existingItem.name);
        await db('physical_items').where('id', id).update({
          spine_color: colors.dominant,
          spine_color_accent: colors.accent,
        });
        const updated = await db('physical_items').where('id', id).first();
        return res.json({
          spine_color: updated.spine_color,
          spine_color_accent: updated.spine_color_accent,
          case_color: updated.case_color,
          spine_display: updated.spine_display,
        });
      } else {
        return res.status(400).json({ error: 'No cover art available for color detection' });
      }
    }

    // Manual color override
    const isValidHexColor = (v: any) => v === null || v === '' || (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v));
    for (const [field, value] of [['spine_color', spine_color], ['spine_color_accent', spine_color_accent], ['case_color', case_color]] as const) {
      if (value !== undefined && !isValidHexColor(value)) {
        return res.status(400).json({ error: `${field} must be a hex color like #1a3c5e` });
      }
    }
    if (spine_display !== undefined && spine_display !== null && spine_display !== 'color' && spine_display !== 'photo') {
      return res.status(400).json({ error: "spine_display must be 'color', 'photo', or null" });
    }

    const updateData: any = {};
    if (spine_color !== undefined) updateData.spine_color = spine_color || null;
    if (spine_color_accent !== undefined) updateData.spine_color_accent = spine_color_accent || null;
    if (case_color !== undefined) updateData.case_color = case_color || null;
    if (spine_display !== undefined) updateData.spine_display = spine_display || null;

    await db('physical_items').where('id', id).update(updateData);
    const updated = await db('physical_items').where('id', id).first();
    res.json({
      spine_color: updated.spine_color,
      spine_color_accent: updated.spine_color_accent,
      case_color: updated.case_color,
      spine_display: updated.spine_display,
    });
  } catch (error) {
    console.error('Error updating spine colors:', error);
    res.status(500).json({ error: 'Failed to update spine colors' });
  }
});

export default router;

