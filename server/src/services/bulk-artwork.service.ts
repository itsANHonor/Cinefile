import { db } from '../database';
import { CustomImageEntry, parseCustomImagesFromRow } from '../utils/custom-images.util';
import { coverScraperService } from './cover-scraper.service';
import { jobTracker } from './job-tracker.service';
import { analyzeCoverImage } from './packshot-analyzer.service';
import { extractSpineColors } from './color.service';

export interface BackfillItemSummary {
  id: number;
  name: string;
  reason: string;
}

export interface BulkArtworkJobMeta {
  jobId: string;
  updated: number;
  skipped: number;
  needsReview: BackfillItemSummary[];
}

const jobMetaMap = new Map<string, BulkArtworkJobMeta>();

/**
 * Safe non-destructive merge: only adds incoming side images whose normalized label
 * is NOT already present in `existing`, preserving all existing user photos.
 */
export function mergeMissingSideImages(
  existing: CustomImageEntry[],
  incoming: Array<{ url: string; label: string }>
): { merged: CustomImageEntry[]; addedCount: number } {
  const existingLabels = new Set(
    existing
      .map((img) => (img.label || '').trim().toLowerCase())
      .filter(Boolean)
  );
  const existingUrls = new Set(existing.map((img) => img.url));
  const merged = [...existing];
  let addedCount = 0;

  for (const cand of incoming) {
    const labelKey = (cand.label || '').trim().toLowerCase();
    if (!cand.url || existingUrls.has(cand.url)) continue;
    if (labelKey && existingLabels.has(labelKey)) continue;
    if (merged.length >= 24) break;
    merged.push({ url: cand.url, label: cand.label || undefined });
    existingUrls.add(cand.url);
    if (labelKey) existingLabels.add(labelKey);
    addedCount += 1;
  }

  return { merged, addedCount };
}

function findCandidateReleaseUrl(row: any): string | null {
  try {
    const links = row.store_links ? JSON.parse(row.store_links) : [];
    if (Array.isArray(links)) {
      const br = links.find((l: any) => typeof l?.url === 'string' && l.url.includes('blu-ray.com'));
      if (br) return br.url;
      const amz = links.find((l: any) => typeof l?.url === 'string' && l.url.includes('amazon.'));
      if (amz) return amz.url;
    }
  } catch {
    // ignore malformed store_links
  }
  if (row.asin && /^[A-Z0-9]{10}$/i.test(String(row.asin).trim())) {
    return String(row.asin).trim().toUpperCase();
  }
  return null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function getBulkArtworkJobMeta(jobId: string): BulkArtworkJobMeta | undefined {
  return jobMetaMap.get(jobId);
}

/**
 * Start a throttled, cancellable bulk package-art backfill job reusing jobTracker.
 * Prioritizes items with existing Blu-ray.com links or Amazon ASINs and NEVER overwrites
 * existing saved sides.
 */
export async function startBulkArtworkBackfill(options: {
  itemIds?: number[];
  delayMs?: number;
} = {}): Promise<{ jobId: string; total: number }> {
  let query = db('physical_items').where(function () {
    this.where('archived', 0).orWhereNull('archived');
  });
  if (options.itemIds && options.itemIds.length > 0) {
    query = query.whereIn('id', options.itemIds);
  }
  const rows = await query.select(
    'id',
    'name',
    'physical_format',
    'custom_images',
    'custom_image_url',
    'store_links',
    'asin',
    'barcode'
  );

  // Prioritize items missing Back or Spine sides
  const targets = rows.filter((row: any) => {
    const imgs = parseCustomImagesFromRow(row.custom_images, row.custom_image_url);
    const labels = new Set(imgs.map((i) => (i.label || '').toLowerCase()));
    return !labels.has('back') || !labels.has('spine');
  });

  // Sort items with direct release URLs/ASINs first
  targets.sort((a: any, b: any) => {
    const ha = findCandidateReleaseUrl(a) ? 0 : 1;
    const hb = findCandidateReleaseUrl(b) ? 0 : 1;
    return ha - hb;
  });

  const jobId = `art-backfill-${Date.now()}`;
  const delayMs = Math.max(400, options.delayMs ?? 1200);
  jobTracker.createJob(jobId, targets.length);
  jobTracker.updateJob(jobId, { status: 'running' });

  const meta: BulkArtworkJobMeta = {
    jobId,
    updated: 0,
    skipped: 0,
    needsReview: [],
  };
  jobMetaMap.set(jobId, meta);

  // Run asynchronously so caller receives jobId immediately
  (async () => {
    for (let i = 0; i < targets.length; i++) {
      const state = jobTracker.getJob(jobId);
      if (!state || state.status === 'cancelled') break;

      const row = targets[i];
      jobTracker.updateJob(jobId, { current: row.name });

      try {
        let releaseUrl = findCandidateReleaseUrl(row);
        // Prefer Blu-ray.com flat scans before falling back to Amazon angled packshots
        if (!releaseUrl && row.barcode) {
          releaseUrl = await coverScraperService.findBlurayMatchForRelease(String(row.barcode));
          if (!releaseUrl) {
            const barcodeSearch = await coverScraperService.searchCovers(String(row.barcode), ['bluray', 'amazon']);
            const hit = barcodeSearch.results.find((r) => r.productUrl || r.asin);
            releaseUrl = hit?.productUrl || hit?.asin || null;
          }
        }
        if (!releaseUrl) {
          releaseUrl = await coverScraperService.findBlurayMatchForRelease(row.name);
        }
        if (!releaseUrl) {
          const searchRes = await coverScraperService.searchCovers(row.name, ['bluray', 'amazon']);
          const blurayFirst = searchRes.results.find((r) => r.source === 'bluray' && r.productUrl);
          const firstWithUrl = blurayFirst || searchRes.results.find((r) => r.productUrl || r.asin);
          releaseUrl = firstWithUrl?.productUrl || firstWithUrl?.asin || null;
        }

        if (!releaseUrl) {
          meta.needsReview.push({ id: row.id, name: row.name, reason: 'No matching release found' });
          meta.skipped += 1;
        } else {
          const existing = parseCustomImagesFromRow(row.custom_images, row.custom_image_url);
          const existingLabels = new Set(existing.map((img) => (img.label || '').toLowerCase()));
          let bundle;
          try {
            bundle = await coverScraperService.extractReleaseBundle(releaseUrl);
          } catch (err: any) {
            const status = err?.response?.status;
            if (status === 429 || status === 503) {
              await sleep(delayMs * 3);
              bundle = await coverScraperService.extractReleaseBundle(releaseUrl);
            } else {
              throw err;
            }
          }

          const missing = bundle.images.filter((img) => {
            const lbl = img.suggestedLabel.toLowerCase();
            if (lbl.startsWith('gallery ') || lbl === 'overview') return false;
            return !existingLabels.has(lbl);
          });

          if (missing.length === 0) {
            meta.skipped += 1;
          } else {
            // Keep bulk backfill conservative: skip auto-cropping angled 3D packshots
            // and queue them for 1-click Preview & Confirm in the item editor.
            const safeFlat: Array<{ url: string; label: string }> = [];
            let flaggedAngled = false;

            for (const cand of missing) {
              if (cand.detectedArchetype === 'angled_packshot_3d') {
                flaggedAngled = true;
                continue;
              }
              if (bundle.source === 'amazon' && (cand.suggestedLabel === 'Front' || cand.suggestedLabel === 'Back')) {
                try {
                  const analysis = await analyzeCoverImage(cand.url);
                  if (analysis.archetype === 'angled_packshot_3d' && analysis.confidence !== 'low') {
                    flaggedAngled = true;
                    continue;
                  }
                  if (analysis.localUrl) {
                    safeFlat.push({ url: analysis.localUrl, label: cand.suggestedLabel });
                    continue;
                  }
                } catch {
                  // fall through to normal download
                }
              }
              safeFlat.push({ url: cand.url, label: cand.suggestedLabel });
            }

            if (flaggedAngled) {
              meta.needsReview.push({
                id: row.id,
                name: row.name,
                reason: 'Angled 3D packshot detected — open item to confirm Front + Spine split',
              });
            }

            const downloaded =
              safeFlat.length > 0
                ? await coverScraperService.downloadCoverBundle(
                    safeFlat.filter((s) => !s.url.startsWith('/uploads/'))
                  )
                : [];
            const localAlready = safeFlat.filter((s) => s.url.startsWith('/uploads/'));
            const { merged, addedCount } = mergeMissingSideImages(existing, [
              ...localAlready,
              ...downloaded,
            ]);

            if (addedCount > 0) {
              const updatePayload: Record<string, any> = {
                custom_images: JSON.stringify(merged),
                custom_image_url: merged[0]?.url || row.custom_image_url || null,
                updated_at: db.fn.now(),
              };

              // Auto-extract spine color from newly added Front cover for cohesive shelves
              const newFront = [...localAlready, ...downloaded].find(
                (i) => i.label.toLowerCase() === 'front'
              );
              if (newFront) {
                try {
                  const colors = await extractSpineColors(newFront.url, row.name);
                  updatePayload.spine_color = colors.dominant;
                  updatePayload.spine_color_accent = colors.accent;
                } catch {
                  // non-fatal
                }
              }

              await db('physical_items').where('id', row.id).update(updatePayload);
              meta.updated += 1;
              jobTracker.updateJob(jobId, { successful: meta.updated });
            } else {
              meta.skipped += 1;
            }
          }
        }
      } catch (err: any) {
        meta.needsReview.push({
          id: row.id,
          name: row.name,
          reason: err?.message || 'Scrape error',
        });
        jobTracker.addError(jobId, row.id, row.name, err?.message || 'Scrape error');
        jobTracker.updateJob(jobId, { failed: (jobTracker.getJob(jobId)?.failed || 0) + 1 });
      }

      jobTracker.updateJob(jobId, { completed: i + 1 });
      if (i < targets.length - 1) {
        await sleep(delayMs);
      }
    }

    const finalState = jobTracker.getJob(jobId);
    if (finalState && finalState.status === 'running') {
      jobTracker.updateJob(jobId, { status: 'completed', endTime: Date.now(), current: undefined });
    }
  })().catch((err) => {
    console.error('Bulk artwork backfill error:', err);
    jobTracker.updateJob(jobId, { status: 'failed', endTime: Date.now() });
  });

  return { jobId, total: targets.length };
}
