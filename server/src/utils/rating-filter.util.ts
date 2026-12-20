/**
 * Utilities for parsing and applying Letterboxd half-star rating filters (0.5 - 5.0).
 */

export function parseRatingParam(raw: unknown): number[] {
  if (raw === undefined || raw === null) return [];
  const rawList = Array.isArray(raw) ? raw : String(raw).split(',');
  const ratings = new Set<number>();

  for (const entry of rawList) {
    const trimmed = String(entry).trim();
    if (!trimmed) continue;
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num < 0.5 || num > 5) continue;
    const normalized = Math.min(5, Math.max(0.5, Math.round(num * 2) / 2));
    ratings.add(normalized);
  }

  return Array.from(ratings).sort((a, b) => b - a);
}

/**
 * Filter a `physical_items` query to items containing at least one media entry
 * whose normalized Letterboxd rating matches any value in `ratingParam`.
 */
export function applyItemRatingFilter(query: any, ratingParam: unknown): any {
  const ratings = parseRatingParam(ratingParam);
  if (ratings.length === 0) return query;

  const placeholders = ratings.map(() => '?').join(', ');
  return query.whereRaw(
    `EXISTS (
      SELECT 1 FROM physical_item_media
      JOIN media ON physical_item_media.media_id = media.id
      WHERE physical_item_media.physical_item_id = physical_items.id
      AND media.letterboxd_rating IS NOT NULL
      AND ROUND(media.letterboxd_rating * 2) / 2 IN (${placeholders})
    )`,
    ratings
  );
}

/**
 * Filter a query where `media` table is in scope to rows whose normalized
 * Letterboxd rating matches any value in `ratingParam`.
 */
export function applyMediaRatingFilter(query: any, ratingParam: unknown): any {
  const ratings = parseRatingParam(ratingParam);
  if (ratings.length === 0) return query;

  const placeholders = ratings.map(() => '?').join(', ');
  return query.whereRaw(
    `media.letterboxd_rating IS NOT NULL AND ROUND(media.letterboxd_rating * 2) / 2 IN (${placeholders})`,
    ratings
  );
}
