import { db } from '../database';
import { extractSpineColors, isColorExtractionAvailable } from './color.service';

const BATCH_SIZE = 25;
const BATCH_DELAY_MS = 250;

let running = false;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * One-time-per-startup background job that samples cover art for items that
 * have no spine color yet and stores the extracted colors. Runs with low
 * concurrency and yields between batches so it never interferes with serving
 * requests. Extraction failures are skipped quietly — items can always be
 * auto-detected or edited manually later.
 */
export async function startSpineColorBackfill(): Promise<void> {
  if (running) return;
  running = true;

  // Fire-and-forget: never block server startup or requests
  void (async () => {
    try {
      if (!(await isColorExtractionAvailable())) {
        console.log('🎨 Spine color backfill skipped: sharp is unavailable in this environment');
        return;
      }

      const candidates = await db('physical_items')
        .whereNull('spine_color')
        .andWhere(function () {
          this.where('archived', 0).orWhereNull('archived');
        })
        .select('id', 'name', 'custom_image_url')
        .orderBy('id', 'asc');

      if (candidates.length === 0) return;
      console.log(`🎨 Spine color backfill: sampling covers for ${candidates.length} item(s) in the background`);

      let filled = 0;
      let failed = 0;

      for (let i = 0; i < candidates.length; i += BATCH_SIZE) {
        const batch = candidates.slice(i, i + BATCH_SIZE);

        for (const item of batch) {
          try {
            let coverUrl: string | null = item.custom_image_url || null;
            if (!coverUrl) {
              const linkedMedia = await db('physical_item_media')
                .join('media', 'physical_item_media.media_id', 'media.id')
                .where('physical_item_media.physical_item_id', item.id)
                .select('media.cover_art_url')
                .orderBy('physical_item_media.disc_number', 'asc')
                .first();
              coverUrl = linkedMedia?.cover_art_url || null;
            }
            if (!coverUrl) {
              failed++;
              continue;
            }

            const colors = await extractSpineColors(coverUrl, item.name);
            await db('physical_items').where('id', item.id).whereNull('spine_color').update({
              spine_color: colors.dominant,
              spine_color_accent: colors.accent,
            });
            filled++;
          } catch {
            failed++;
          }
        }

        if (i + BATCH_SIZE < candidates.length) {
          await sleep(BATCH_DELAY_MS);
        }
      }

      console.log(`🎨 Spine color backfill complete: ${filled} item(s) colored, ${failed} skipped (no usable cover)`);
    } catch (error) {
      console.warn('🎨 Spine color backfill failed:', error instanceof Error ? error.message : error);
    }
  })();
}
