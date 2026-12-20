import { db } from '../database';
import { calculateSortName } from '../utils/sort-name.util';
import { parseEditionTags } from '../utils/edition-tags.util';
import { applyMediaActorFilter, applyMediaDirectorFilter } from '../utils/person-filter.util';
import { applyMediaRatingFilter } from '../utils/rating-filter.util';
import { parseCustomImagesFromRow } from '../utils/custom-images.util';
import { normalizeCost } from '../utils/identifiers.util';

const CANONICAL_FORMATS = [
  '4K UHD',
  '3D Blu-ray',
  'Blu-ray',
  'DVD',
  'Digital-UHD',
  'Digital-HD',
  'Digital-SD',
  'LaserDisc',
  'VHS',
];

function compareFormats(a: string, b: string): number {
  const indexA = CANONICAL_FORMATS.indexOf(a);
  const indexB = CANONICAL_FORMATS.indexOf(b);
  if (indexA === -1 && indexB === -1) return a.localeCompare(b);
  if (indexA === -1) return 1;
  if (indexB === -1) return -1;
  return indexA - indexB;
}

function safeParseJsonArray<T = any>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function getTvShowDisplayTitle(m: { tv_show_name?: string | null; title?: string | null }): string {
  if (m.tv_show_name && typeof m.tv_show_name === 'string' && m.tv_show_name.trim()) {
    return m.tv_show_name.trim();
  }
  const raw = typeof m.title === 'string' ? m.title.trim() : '';
  return raw.replace(/\s*[-–:]\s*(?:Season\s+\d+|Specials|Series\s+\d+)\s*$/i, '').trim() || raw;
}

export function getTvShowGroupKey(m: {
  tv_show_tmdb_id?: number | null;
  tv_show_name?: string | null;
  title?: string | null;
}): string {
  if (m.tv_show_tmdb_id) {
    return `tv:tmdb:${m.tv_show_tmdb_id}`;
  }
  return `tv:name:${getTvShowDisplayTitle(m).toLowerCase()}`;
}

function compareTvSeasons(a: any, b: any): number {
  const aNum = a.season_number;
  const bNum = b.season_number;
  const aRank = aNum != null && aNum > 0 ? aNum : aNum === 0 ? 10000 : 10001;
  const bRank = bNum != null && bNum > 0 ? bNum : bNum === 0 ? 10000 : 10001;
  if (aRank !== bRank) return aRank - bRank;
  return (a.release_date || '').localeCompare(b.release_date || '') || Number(a.id) - Number(b.id);
}

function getDirectorLastName(director?: string | null): string {
  if (!director || !director.trim()) return '';
  const trimmed = director.trim();
  const idx = trimmed.indexOf(' ');
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
}

export interface CollectionMediaQueryParams {
  format?: unknown;
  genres?: unknown;
  decades?: unknown;
  editions?: unknown;
  edition?: unknown;
  versions?: unknown;
  version?: unknown;
  series?: unknown;
  director?: unknown;
  actor?: unknown;
  rating?: unknown;
  sort_by?: unknown;
  sort_order?: unknown;
  search?: unknown;
  media_type?: unknown;
  archived?: unknown;
  page?: unknown;
  limit?: unknown;
}

export interface QueryCollectionMediaOptions {
  queryParams: CollectionMediaQueryParams;
  isAdmin: boolean;
}

export async function queryCollectionMedia({
  queryParams,
  isAdmin,
}: QueryCollectionMediaOptions) {
  const {
    format,
    genres,
    decades,
    editions,
    edition,
    versions,
    version,
    series,
    director,
    actor,
    rating,
    sort_by = 'created_at',
    sort_order = 'desc',
    search,
    media_type,
    archived,
    page = '1',
    limit = '50',
  } = queryParams;

  const showArchived = isAdmin && (archived === 'true' || archived === '1');
  const costPublicSetting = !isAdmin
    ? await db('settings').where({ key: 'cost_public' }).first()
    : null;
  const canSeeCost = isAdmin || costPublicSetting?.value === 'true';

  const archivedSql = showArchived
    ? 'pi.archived = 1'
    : '(pi.archived = 0 OR pi.archived IS NULL)';

  // Build physical-item-level filter predicates that must hold on at least one linked physical item
  const formatValues: string[] =
    format && format !== 'all'
      ? (typeof format === 'string'
          ? format
              .split(',')
              .map((f) => f.trim())
              .filter((f) => f && f !== 'all')
          : [String(format)])
      : [];

  const editionTags = parseEditionTags(editions || edition);
  const versionTags = parseEditionTags(versions || version);

  const applyFilters = (q: any) => {
    // Media must belong to at least one matching (active or archived) physical item
    q = q.whereRaw(
      `EXISTS (
        SELECT 1 FROM physical_item_media pim
        JOIN physical_items pi ON pim.physical_item_id = pi.id
        WHERE pim.media_id = media.id
        AND ${archivedSql}
        ${
          formatValues.length > 0
            ? `AND (${formatValues
                .map(
                  () =>
                    `(CASE WHEN pim.formats IS NOT NULL AND TRIM(pim.formats) != '' AND TRIM(pim.formats) != '[]' THEN pim.formats ELSE pi.physical_format END) LIKE ?`
                )
                .join(' OR ')})`
            : ''
        }
        ${
          editionTags.length > 0
            ? `AND (${editionTags
                .map(
                  () =>
                    `INSTR(',' || REPLACE(REPLACE(REPLACE(LOWER(TRIM(COALESCE(pi.edition_notes, ''))), ',  ', ','), ', ', ','), ' ,', ',') || ',', ?) > 0`
                )
                .join(' OR ')})`
            : ''
        }
        ${
          versionTags.length > 0
            ? `AND (${versionTags
                .map(
                  () =>
                    `INSTR(',' || REPLACE(REPLACE(REPLACE(LOWER(TRIM(COALESCE(pim.version_notes, ''))), ',  ', ','), ', ', ','), ' ,', ',') || ',', ?) > 0`
                )
                .join(' OR ')})`
            : ''
        }
      )`,
      [
        ...formatValues.map((f) => `%"${f}"%`),
        ...editionTags.map((t) => `,${t.toLowerCase()},`),
        ...versionTags.map((t) => `,${t.toLowerCase()},`),
      ]
    );

    // Media type filter
    if (media_type && typeof media_type === 'string' && media_type !== 'all') {
      if (media_type === 'movie') {
        q = q.where(function (this: any) {
          this.where('media.media_type', 'movie').orWhereNull('media.media_type');
        });
      } else {
        q = q.where('media.media_type', media_type);
      }
    }

    // Genres filter (multi-select OR)
    if (genres && typeof genres === 'string') {
      const genreIds = genres
        .split(',')
        .map((g) => parseInt(g.trim(), 10))
        .filter((id) => !isNaN(id));
      if (genreIds.length > 0) {
        q = q.where(function (this: any) {
          genreIds.forEach((genreId, index) => {
            const sql = `EXISTS (
              SELECT 1 FROM json_each(media.genres)
              WHERE json_extract(json_each.value, '$.id') = ?
            )`;
            if (index === 0) this.whereRaw(sql, [genreId]);
            else this.orWhereRaw(sql, [genreId]);
          });
        });
      }
    }

    // Decades filter (multi-select OR)
    if (decades && typeof decades === 'string') {
      const decadeStrings = decades
        .split(',')
        .map((d) => d.trim())
        .filter((d) => d.length > 0);
      if (decadeStrings.length > 0) {
        q = q.where(function (this: any) {
          decadeStrings.forEach((decadeStr, index) => {
            const decadeNum = parseInt(decadeStr.replace(/s$/, ''), 10);
            if (!isNaN(decadeNum)) {
              const startYear = decadeNum;
              const endYear = decadeNum + 9;
              const sql = `(
                media.release_date IS NOT NULL
                AND CAST(SUBSTR(media.release_date, 1, 4) AS INTEGER) >= ?
                AND CAST(SUBSTR(media.release_date, 1, 4) AS INTEGER) <= ?
              )`;
              if (index === 0) this.whereRaw(sql, [startYear, endYear]);
              else this.orWhereRaw(sql, [startYear, endYear]);
            }
          });
        });
      }
    }

    // Director & actor filters
    if (director) {
      q = applyMediaDirectorFilter(q, director);
    }
    if (actor) {
      q = applyMediaActorFilter(q, actor);
    }

    if (rating) {
      q = applyMediaRatingFilter(q, rating);
    }

    // Series filter (multi-select OR)
    if (series && typeof series === 'string') {
      const seriesIds = series
        .split(',')
        .map((s) => parseInt(s.trim(), 10))
        .filter((id) => !isNaN(id));
      if (seriesIds.length > 0) {
        q = q.where(function (this: any) {
          seriesIds.forEach((seriesId, index) => {
            const clause = `(
              media.primary_series_id = ?
              OR EXISTS (
                SELECT 1 FROM movie_series ms
                WHERE ms.media_id = media.id AND ms.series_id = ?
              )
              OR EXISTS (
                SELECT 1 FROM physical_item_media pim
                JOIN physical_items pi ON pim.physical_item_id = pi.id
                WHERE pim.media_id = media.id
                AND ${archivedSql}
                AND (pi.sort_series_id = ? OR pi.primary_series_id = ?)
              )
            )`;
            const bindings = [seriesId, seriesId, seriesId, seriesId];
            if (index === 0) this.whereRaw(clause, bindings);
            else this.orWhereRaw(clause, bindings);
          });
        });
      }
    }

    // Search filter (matches movie metadata OR linked physical item metadata)
    if (search && typeof search === 'string' && search.trim() !== '') {
      const searchTerm = `%${search.trim()}%`;
      const compactBarcodeTerm = `%${search.trim().replace(/[\s-]+/g, '')}%`;
      q = q.where(function (this: any) {
        this.where('media.title', 'like', searchTerm)
          .orWhere('media.original_title', 'like', searchTerm)
          .orWhere('media.tv_show_name', 'like', searchTerm)
          .orWhere('media.director', 'like', searchTerm)
          .orWhere('media.synopsis', 'like', searchTerm)
          .orWhereRaw(
            `EXISTS (
              SELECT 1 FROM json_each(media.cast)
              WHERE json_each.value LIKE ?
            )`,
            [searchTerm]
          )
          .orWhereRaw(
            `EXISTS (
              SELECT 1 FROM physical_item_media pim
              JOIN physical_items pi ON pim.physical_item_id = pi.id
              WHERE pim.media_id = media.id
              AND ${archivedSql}
              AND (
                pi.name LIKE ? OR
                pi.edition_notes LIKE ? OR
                pi.barcode LIKE ? OR
                pi.asin LIKE ? OR
                pim.version_notes LIKE ?
              )
            )`,
            [searchTerm, searchTerm, compactBarcodeTerm, searchTerm, searchTerm]
          );
      });
    }

    return q;
  };

  // Load matching media rows with latest linked physical item timestamp, then group TV seasons by show
  const rawMediaRows: any[] = await applyFilters(db('media')).select(
    'media.*',
    db.raw(`(
      SELECT MAX(pi.created_at)
      FROM physical_item_media pim
      JOIN physical_items pi ON pim.physical_item_id = pi.id
      WHERE pim.media_id = media.id
      AND ${archivedSql}
    ) as latest_item_created_at`)
  );

  interface GroupedTitleEntry {
    key: string;
    isTVShow: boolean;
    rows: any[];
    rep: any;
    displayTitle: string;
    releaseDate: string | null;
    latestAddedAt: string;
  }

  const entryByKey = new Map<string, GroupedTitleEntry>();
  const groupedEntries: GroupedTitleEntry[] = [];

  for (const row of rawMediaRows) {
    if (row.media_type === 'tv_season') {
      const key = getTvShowGroupKey(row);
      let entry = entryByKey.get(key);
      if (!entry) {
        entry = {
          key,
          isTVShow: true,
          rows: [row],
          rep: row,
          displayTitle: getTvShowDisplayTitle(row),
          releaseDate: row.release_date || null,
          latestAddedAt: row.latest_item_created_at || row.created_at || '',
        };
        entryByKey.set(key, entry);
        groupedEntries.push(entry);
      } else {
        entry.rows.push(row);
        const rowLatest = row.latest_item_created_at || row.created_at || '';
        if (rowLatest > entry.latestAddedAt) {
          entry.latestAddedAt = rowLatest;
        }
      }
    } else {
      groupedEntries.push({
        key: `movie:${row.id}`,
        isTVShow: false,
        rows: [row],
        rep: row,
        displayTitle: row.title || '',
        releaseDate: row.release_date || null,
        latestAddedAt: row.latest_item_created_at || row.created_at || '',
      });
    }
  }

  // Normalize TV show representative metadata (earliest regular season, premiere date, cover art)
  for (const entry of groupedEntries) {
    if (!entry.isTVShow) continue;
    entry.rows.sort(compareTvSeasons);
    const primary = entry.rows[0];
    entry.rep = primary;
    entry.displayTitle = getTvShowDisplayTitle(primary);
    const releaseDates = entry.rows
      .map((r) => r.release_date)
      .filter((d): d is string => typeof d === 'string' && d.trim().length > 0)
      .sort();
    entry.releaseDate = releaseDates[0] || null;
  }

  const total = groupedEntries.length;

  // Pagination
  const pageNum = Math.max(parseInt(String(page), 10) || 1, 1);
  const limitNum = Math.min(Math.max(parseInt(String(limit), 10) || 50, 1), 200);
  const offset = (pageNum - 1) * limitNum;
  const totalPages = Math.ceil(total / limitNum);

  const sortDirection = sort_order === 'asc' ? 'asc' : 'desc';
  const isSeriesSort = sort_by === 'series_sort';

  // Preload series associations when sorting by series
  const preloadedSeriesIds = new Set<number>();
  let allMovieSeriesAssocs: any[] = [];
  const seriesById = new Map<number, any>();

  if (isSeriesSort && rawMediaRows.length > 0) {
    const allIds = rawMediaRows.map((m) => m.id);
    allMovieSeriesAssocs = await db('movie_series')
      .whereIn('media_id', allIds)
      .select('media_id', 'series_id', 'sort_order');

    rawMediaRows.forEach((m) => {
      if (m.primary_series_id) preloadedSeriesIds.add(m.primary_series_id);
    });
    allMovieSeriesAssocs.forEach((a) => preloadedSeriesIds.add(a.series_id));

    if (preloadedSeriesIds.size > 0) {
      const seriesRows = await db('series')
        .whereIn('id', Array.from(preloadedSeriesIds))
        .select('id', 'name', 'sort_name', 'internal_sort_method');
      seriesRows.forEach((s) => seriesById.set(s.id, s));
    }

    const assocByMediaId = new Map<number, Array<{ series_id: number; sort_order: number | null }>>();
    allMovieSeriesAssocs.forEach((a) => {
      if (!assocByMediaId.has(a.media_id)) assocByMediaId.set(a.media_id, []);
      assocByMediaId.get(a.media_id)!.push({ series_id: a.series_id, sort_order: a.sort_order });
    });

    const getPrimarySeries = (entry: GroupedTitleEntry) => {
      for (const m of entry.rows) {
        if (m.primary_series_id && seriesById.has(m.primary_series_id)) {
          return seriesById.get(m.primary_series_id);
        }
      }
      for (const m of entry.rows) {
        const assocs = assocByMediaId.get(m.id);
        if (assocs && assocs.length > 0) {
          return seriesById.get(assocs[0].series_id) ?? null;
        }
      }
      return null;
    };

    groupedEntries.sort((a, b) => {
      const seriesA = getPrimarySeries(a);
      const seriesB = getPrimarySeries(b);

      const primaryKeyA = seriesA?.sort_name || calculateSortName(a.displayTitle);
      const primaryKeyB = seriesB?.sort_name || calculateSortName(b.displayTitle);

      const primaryCompare = primaryKeyA.localeCompare(primaryKeyB, undefined, {
        sensitivity: 'base',
      });
      if (primaryCompare !== 0) {
        return sortDirection === 'asc' ? primaryCompare : -primaryCompare;
      }

      if (seriesA && seriesB && seriesA.id === seriesB.id) {
        const sortMethod = seriesA.internal_sort_method || 'chronological';
        let secondaryA: string | number | null = null;
        let secondaryB: string | number | null = null;

        if (sortMethod === 'chronological') {
          secondaryA = a.releaseDate;
          secondaryB = b.releaseDate;
        } else if (sortMethod === 'alphabetical') {
          secondaryA = calculateSortName(a.displayTitle);
          secondaryB = calculateSortName(b.displayTitle);
        } else if (sortMethod === 'custom') {
          const aAssoc = (assocByMediaId.get(a.rep.id) || []).find(
            (x) => x.series_id === seriesA.id && x.sort_order !== null
          );
          const bAssoc = (assocByMediaId.get(b.rep.id) || []).find(
            (x) => x.series_id === seriesB.id && x.sort_order !== null
          );
          secondaryA = aAssoc ? aAssoc.sort_order : null;
          secondaryB = bAssoc ? bAssoc.sort_order : null;
        }

        if (secondaryA === null && secondaryB !== null) {
          return sortDirection === 'asc' ? 1 : -1;
        }
        if (secondaryA !== null && secondaryB === null) {
          return sortDirection === 'asc' ? -1 : 1;
        }
        if (secondaryA !== null && secondaryB !== null) {
          const secCompare =
            typeof secondaryA === 'string' && typeof secondaryB === 'string'
              ? secondaryA.localeCompare(secondaryB, undefined, { sensitivity: 'base' })
              : (secondaryA as number) - (secondaryB as number);
          if (secCompare !== 0) {
            return sortDirection === 'asc' ? secCompare : -secCompare;
          }
        }
      }

      const fallbackCompare = calculateSortName(a.displayTitle).localeCompare(
        calculateSortName(b.displayTitle),
        undefined,
        { sensitivity: 'base' }
      );
      return sortDirection === 'asc' ? fallbackCompare : -fallbackCompare;
    });
  } else if (sort_by === 'title') {
    groupedEntries.sort((a, b) => {
      const cmp = calculateSortName(a.displayTitle).localeCompare(
        calculateSortName(b.displayTitle),
        undefined,
        { sensitivity: 'base' }
      );
      return (sortDirection === 'asc' ? cmp : -cmp) || a.rep.id - b.rep.id;
    });
  } else if (sort_by === 'director_last_name') {
    groupedEntries.sort((a, b) => {
      const dirA = getDirectorLastName(a.rep.director);
      const dirB = getDirectorLastName(b.rep.director);
      if (!dirA && dirB) return 1;
      if (dirA && !dirB) return -1;
      const cmp = dirA.localeCompare(dirB, undefined, { sensitivity: 'base' });
      if (cmp !== 0) return sortDirection === 'asc' ? cmp : -cmp;
      return (a.releaseDate || '').localeCompare(b.releaseDate || '') ||
        a.displayTitle.localeCompare(b.displayTitle, undefined, { sensitivity: 'base' });
    });
  } else if (sort_by === 'release_date') {
    groupedEntries.sort((a, b) => {
      if (!a.releaseDate && b.releaseDate) return 1;
      if (a.releaseDate && !b.releaseDate) return -1;
      const cmp = (a.releaseDate || '').localeCompare(b.releaseDate || '');
      if (cmp !== 0) return sortDirection === 'asc' ? cmp : -cmp;
      return a.displayTitle.localeCompare(b.displayTitle, undefined, { sensitivity: 'base' });
    });
  } else {
    // Default: created_at (most recently added physical copy in the collection)
    groupedEntries.sort((a, b) => {
      const cmp = a.latestAddedAt.localeCompare(b.latestAddedAt);
      if (cmp !== 0) return sortDirection === 'asc' ? cmp : -cmp;
      return b.rep.id - a.rep.id;
    });
  }

  const pageEntries = groupedEntries.slice(offset, offset + limitNum);
  const pageMediaIds = pageEntries.flatMap((entry) => entry.rows.map((r) => Number(r.id)));

  // Batch fetch series associations for the page (if not already loaded)
  if (!isSeriesSort && pageMediaIds.length > 0) {
    allMovieSeriesAssocs = await db('movie_series')
      .whereIn('media_id', pageMediaIds)
      .select('media_id', 'series_id', 'sort_order');

    const seriesIds = new Set<number>();
    pageEntries.forEach((entry) => {
      entry.rows.forEach((m) => {
        if (m.primary_series_id) seriesIds.add(m.primary_series_id);
      });
    });
    allMovieSeriesAssocs.forEach((a) => seriesIds.add(a.series_id));

    if (seriesIds.size > 0) {
      const seriesRows = await db('series')
        .whereIn('id', Array.from(seriesIds))
        .select('id', 'name', 'sort_name');
      seriesRows.forEach((s) => seriesById.set(s.id, s));
    }
  }

  // Batch fetch all linked physical items for this page of media
  const linkedItemRows =
    pageMediaIds.length > 0
      ? await db('physical_item_media as pim')
          .join('physical_items as pi', 'pim.physical_item_id', 'pi.id')
          .whereIn('pim.media_id', pageMediaIds)
          .whereRaw(archivedSql)
          .select(
            'pim.media_id',
            'pim.id as link_id',
            'pim.disc_number',
            'pim.formats as link_formats',
            'pim.version_notes as link_version_notes',
            'pi.id as physical_item_id',
            'pi.name',
            'pi.physical_format',
            'pi.edition_notes',
            'pi.notes',
            'pi.notes_public',
            'pi.archived',
            'pi.archive_reason',
            'pi.custom_image_url',
            'pi.custom_images',
            'pi.purchase_date',
            'pi.cost',
            'pi.thickness_units',
            'pi.created_at as item_created_at'
          )
          .orderBy('pi.created_at', 'desc')
          .orderBy('pim.id', 'asc')
      : [];

  const linkedPhysicalItemIds = Array.from(
    new Set(linkedItemRows.map((r: any) => Number(r.physical_item_id)))
  );

  // Batch fetch distinct media count per physical item (so UI knows if a copy is part of a box set)
  const mediaCountByItemId = new Map<number, number>();
  if (linkedPhysicalItemIds.length > 0) {
    const countRows = await db('physical_item_media')
      .whereIn('physical_item_id', linkedPhysicalItemIds)
      .groupBy('physical_item_id')
      .select('physical_item_id')
      .countDistinct('media_id as media_count');

    countRows.forEach((r: any) => {
      mediaCountByItemId.set(Number(r.physical_item_id), Number(r.media_count) || 1);
    });
  }

  // Batch fetch shelf placements for all linked physical items
  const placementByItemId = new Map<number, any>();
  if (linkedPhysicalItemIds.length > 0) {
    const placements = await db('shelf_placements')
      .leftJoin('shelves', 'shelf_placements.shelf_id', 'shelves.id')
      .leftJoin('shelf_groups', 'shelves.group_id', 'shelf_groups.id')
      .whereIn('shelf_placements.physical_item_id', linkedPhysicalItemIds)
      .select(
        'shelf_placements.id',
        'shelf_placements.shelf_id',
        'shelf_placements.physical_item_id',
        'shelf_placements.position',
        'shelves.display_name as shelf_display_name',
        'shelf_groups.display_name as group_display_name'
      );

    placements.forEach((p: any) => {
      placementByItemId.set(p.physical_item_id, {
        id: p.id,
        shelf_id: p.shelf_id,
        physical_item_id: p.physical_item_id,
        position: p.position,
        shelf_display_name: p.shelf_display_name,
        group_display_name: p.group_display_name,
      });
    });
  }

  // Group and deduplicate physical items per media_id
  const itemsByMediaId = new Map<number, Map<number, any>>();
  for (const row of linkedItemRows) {
    const mediaId = Number(row.media_id);
    const piId = Number(row.physical_item_id);
    if (!itemsByMediaId.has(mediaId)) {
      itemsByMediaId.set(mediaId, new Map());
    }
    const perMediaMap = itemsByMediaId.get(mediaId)!;

    const itemFormats = safeParseJsonArray<string>(row.physical_format);
    const linkFormats = safeParseJsonArray<string>(row.link_formats);
    const effectiveFormats = linkFormats.length > 0 ? linkFormats : itemFormats;
    const linkVersionTags = parseEditionTags(row.link_version_notes);

    if (!perMediaMap.has(piId)) {
      const parsedCustomImages = parseCustomImagesFromRow(row.custom_images, row.custom_image_url);
      const entry: any = {
        id: piId,
        name: row.name,
        physical_format: itemFormats,
        formats: [...effectiveFormats],
        edition_notes: row.edition_notes || undefined,
        version_notes: linkVersionTags.length > 0 ? linkVersionTags.join(', ') : null,
        disc_number: row.disc_number ?? undefined,
        custom_image_url: parsedCustomImages[0]?.url || row.custom_image_url || undefined,
        custom_images: parsedCustomImages,
        purchase_date: row.purchase_date || undefined,
        cost: canSeeCost ? normalizeCost(row.cost) : undefined,
        notes: isAdmin ? row.notes : row.notes_public ? row.notes : undefined,
        archived: isAdmin ? Boolean(row.archived) : undefined,
        archive_reason: isAdmin ? row.archive_reason || null : undefined,
        thickness_units: row.thickness_units || 1,
        media_count: mediaCountByItemId.get(piId) || 1,
        shelf_placement: placementByItemId.get(piId) || null,
        created_at: row.item_created_at || undefined,
      };
      if (!isAdmin) {
        delete entry.archived;
        delete entry.archive_reason;
        if (!canSeeCost) delete entry.cost;
      }
      perMediaMap.set(piId, entry);
    } else {
      // Movie linked multiple times on the same physical item (e.g. multiple cuts/discs)
      const existing = perMediaMap.get(piId)!;
      const mergedFormats = Array.from(new Set([...existing.formats, ...effectiveFormats])).sort(
        compareFormats
      );
      existing.formats = mergedFormats;
      const mergedVersions = parseEditionTags([existing.version_notes, ...linkVersionTags]);
      existing.version_notes = mergedVersions.length > 0 ? mergedVersions.join(', ') : null;
    }
  }

  // Build response items
  const items = pageEntries.map((entry) => {
    const m = entry.rep;
    const entryMediaIds = new Set(entry.rows.map((r) => Number(r.id)));

    const seriesSeen = new Set<number>();
    const mediaSeries: any[] = [];
    for (const a of allMovieSeriesAssocs) {
      if (!entryMediaIds.has(Number(a.media_id))) continue;
      const s = seriesById.get(a.series_id);
      if (s && !seriesSeen.has(s.id)) {
        seriesSeen.add(s.id);
        mediaSeries.push(s);
      }
    }

    const preferredSeriesId = entry.rows.find((r) => r.primary_series_id)?.primary_series_id;
    if (preferredSeriesId) {
      const idx = mediaSeries.findIndex((s: any) => s.id === preferredSeriesId);
      if (idx > 0) {
        const [preferred] = mediaSeries.splice(idx, 1);
        mediaSeries.unshift(preferred);
      } else if (idx === -1) {
        const preferred = seriesById.get(preferredSeriesId);
        if (preferred) mediaSeries.unshift(preferred);
      }
    }

    // Merge and deduplicate physical items across all media rows in this entry (e.g., Complete Series box sets)
    const ownedItemsMap = new Map<number, any>();
    for (const row of entry.rows) {
      const perMedia = itemsByMediaId.get(Number(row.id));
      if (!perMedia) continue;
      for (const [piId, pi] of perMedia.entries()) {
        if (!ownedItemsMap.has(piId)) {
          ownedItemsMap.set(piId, {
            ...pi,
            formats: [...(pi.formats || [])],
          });
        } else {
          const existing = ownedItemsMap.get(piId)!;
          existing.formats = Array.from(
            new Set<string>([...(existing.formats || []), ...(pi.formats || [])])
          ).sort(compareFormats);
          const mergedVersions = parseEditionTags([existing.version_notes, pi.version_notes]);
          existing.version_notes = mergedVersions.length > 0 ? mergedVersions.join(', ') : null;
        }
      }
    }

    const ownedItems = Array.from(ownedItemsMap.values());

    // Sort formats on each physical item cleanly
    ownedItems.forEach((pi) => {
      pi.formats = Array.from(new Set<string>(pi.formats || [])).sort(compareFormats);
    });

    // Aggregate owned formats, editions, and versions across all physical copies
    const ownedFormatsSet = new Set<string>();
    const rawEditions: string[] = [];
    const rawVersions: string[] = [];

    for (const pi of ownedItems) {
      const fmts = pi.formats && pi.formats.length > 0 ? pi.formats : pi.physical_format || [];
      fmts.forEach((f: string) => ownedFormatsSet.add(f));
      if (pi.edition_notes) rawEditions.push(pi.edition_notes);
      if (pi.version_notes) rawVersions.push(pi.version_notes);
    }

    const owned_formats = Array.from(ownedFormatsSet).sort(compareFormats);
    const owned_editions = parseEditionTags(rawEditions);
    const owned_versions = parseEditionTags(rawVersions);

    if (entry.isTVShow) {
      const tv_show_seasons = entry.rows.map((seasonRow) => {
        const perMedia = itemsByMediaId.get(Number(seasonRow.id));
        const seasonItems = perMedia ? Array.from(perMedia.values()) : [];
        const seasonFormats = new Set<string>();
        const seasonPhysicalItemIds: number[] = [];
        for (const pi of seasonItems) {
          seasonPhysicalItemIds.push(Number(pi.id));
          const fmts = pi.formats && pi.formats.length > 0 ? pi.formats : pi.physical_format || [];
          fmts.forEach((f: string) => seasonFormats.add(f));
        }
        return {
          id: Number(seasonRow.id),
          title: seasonRow.title,
          season_number: seasonRow.season_number ?? null,
          episode_count: seasonRow.episode_count ?? null,
          release_date: seasonRow.release_date || null,
          cover_art_url: seasonRow.cover_art_url || null,
          synopsis: seasonRow.synopsis || null,
          formats: Array.from(seasonFormats).sort(compareFormats),
          physical_item_ids: seasonPhysicalItemIds,
        };
      });

      const totalEpisodes = entry.rows.reduce(
        (sum, r) => sum + (Number(r.episode_count) || 0),
        0
      );
      const hasEpisodeCount = entry.rows.some((r) => r.episode_count != null);
      const coverArtRow = entry.rows.find((r) => r.cover_art_url) || m;
      const synopsisRow = entry.rows.find((r) => r.synopsis) || m;
      const directorRow = entry.rows.find((r) => r.director) || m;
      const castRow = entry.rows.find((r) => r.cast && safeParseJsonArray(r.cast).length > 0) || m;
      const genresRow = entry.rows.find((r) => r.genres && safeParseJsonArray(r.genres).length > 0) || m;
      const ratedRow = entry.rows.find((r) => r.letterboxd_rating != null) || m;

      return {
        id: m.id,
        title: entry.displayTitle,
        original_title: m.original_title || null,
        original_language: m.original_language || null,
        tmdb_id: m.tv_show_tmdb_id || m.tmdb_id,
        synopsis: synopsisRow.synopsis,
        cover_art_url: coverArtRow.cover_art_url,
        release_date: entry.releaseDate,
        director: directorRow.director,
        cast: safeParseJsonArray<string>(castRow.cast),
        genres: safeParseJsonArray<{ id: number; name: string }>(genresRow.genres),
        series: mediaSeries.length > 0 ? mediaSeries : undefined,
        primary_series_id: preferredSeriesId ?? m.primary_series_id,
        media_type: 'tv_season',
        tv_show_tmdb_id: m.tv_show_tmdb_id,
        tv_show_name: entry.displayTitle,
        season_number: entry.rows.length === 1 ? m.season_number : null,
        season_count: entry.rows.length,
        tv_show_seasons,
        episode_count: hasEpisodeCount ? totalEpisodes : null,
        letterboxd_rating: ratedRow.letterboxd_rating ?? null,
        letterboxd_liked: entry.rows.some((r) => Boolean(r.letterboxd_liked)),
        letterboxd_watched: entry.rows.some((r) => Boolean(r.letterboxd_watched)),
        letterboxd_last_watched_date: ratedRow.letterboxd_last_watched_date || null,
        letterboxd_rewatch: entry.rows.some((r) => Boolean(r.letterboxd_rewatch)),
        letterboxd_uri: ratedRow.letterboxd_uri || null,
        letterboxd_updated_at: ratedRow.letterboxd_updated_at || null,
        created_at: m.created_at,
        updated_at: m.updated_at,
        owned_formats,
        owned_editions,
        owned_versions,
        physical_item_count: ownedItems.length,
        physical_items: ownedItems,
      };
    }

    return {
      id: m.id,
      title: m.title,
      original_title: m.original_title || null,
      original_language: m.original_language || null,
      tmdb_id: m.tmdb_id,
      synopsis: m.synopsis,
      cover_art_url: m.cover_art_url,
      release_date: m.release_date,
      director: m.director,
      cast: safeParseJsonArray<string>(m.cast),
      genres: safeParseJsonArray<{ id: number; name: string }>(m.genres),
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
      created_at: m.created_at,
      updated_at: m.updated_at,
      owned_formats,
      owned_editions,
      owned_versions,
      physical_item_count: ownedItems.length,
      physical_items: ownedItems,
    };
  });

  return {
    items,
    pagination: {
      page: pageNum,
      limit: limitNum,
      total,
      totalPages,
      hasNext: pageNum < totalPages,
      hasPrev: pageNum > 1,
    },
  };
}
