import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';

export const SHELF_THUMB_WIDTH = 256;

export function getUploadDir(): string {
  return path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, '../../uploads'));
}

export function getThumbDir(): string {
  return path.join(getUploadDir(), 'thumbs');
}

/**
 * Strictly sanitize a requested upload filename to prevent path traversal.
 * Returns null if the filename attempts directory escape or is invalid.
 */
export function sanitizeUploadFilename(rawFilename: string): string | null {
  if (!rawFilename || typeof rawFilename !== 'string') return null;
  const decoded = decodeURIComponent(rawFilename).trim();
  if (!decoded || decoded.includes('\0') || decoded.includes('/') || decoded.includes('\\')) {
    return null;
  }
  const base = path.basename(decoded);
  if (base !== decoded || base === '.' || base === '..') return null;
  if (!/^[a-zA-Z0-9._-]+$/.test(base)) return null;
  return base;
}

export function getThumbCachePath(filename: string, width = SHELF_THUMB_WIDTH): string {
  const safeWidth = Math.min(512, Math.max(64, Math.round(width)));
  const hash = crypto.createHash('sha1').update(`${filename}:${safeWidth}`).digest('hex');
  return path.join(getThumbDir(), `${hash}_${safeWidth}.webp`);
}

/**
 * Generate (or return cached) compact WebP shelf thumbnail for a local uploaded image.
 * Honors process.env.UPLOAD_DIR for Docker and Electron desktop compatibility.
 */
export async function getOrCreateShelfThumbnail(
  rawFilename: string,
  width = SHELF_THUMB_WIDTH
): Promise<{ path: string; contentType: string } | null> {
  const safeName = sanitizeUploadFilename(rawFilename);
  if (!safeName) return null;

  const uploadDir = getUploadDir();
  const sourcePath = path.resolve(uploadDir, safeName);
  if (!sourcePath.startsWith(uploadDir + path.sep)) return null;
  if (!fs.existsSync(sourcePath)) return null;

  const thumbDir = getThumbDir();
  fs.mkdirSync(thumbDir, { recursive: true });
  const cachePath = getThumbCachePath(safeName, width);

  if (!fs.existsSync(cachePath)) {
    const safeWidth = Math.min(512, Math.max(64, Math.round(width)));
    const tmpPath = `${cachePath}.${process.pid}.${Date.now()}.tmp`;
    try {
      await sharp(sourcePath)
        .rotate()
        .resize({ width: safeWidth, withoutEnlargement: true })
        .webp({ quality: 78 })
        .toFile(tmpPath);
      fs.renameSync(tmpPath, cachePath);
    } catch (err) {
      if (fs.existsSync(tmpPath)) {
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // ignore cleanup failure
        }
      }
      throw err;
    }
  }

  return { path: cachePath, contentType: 'image/webp' };
}

/**
 * Rewrite an image URL to its compact shelf-LOD equivalent:
 * - Local `/uploads/<file>` -> `/api/uploads/thumb/<file>?w=256`
 * - TMDb `/t/p/(w500|w780|w342|original)/...` -> `/t/p/w185/...`
 * - All other URLs returned unchanged (graceful fallback).
 */
export function getShelfThumbnailUrl(imageUrl: string | null | undefined, width = SHELF_THUMB_WIDTH): string | null {
  if (!imageUrl || typeof imageUrl !== 'string') return null;
  const trimmed = imageUrl.trim();
  if (!trimmed) return null;

  const uploadMatch = trimmed.match(/^\/uploads\/([^/?#]+)$/);
  if (uploadMatch) {
    const safe = sanitizeUploadFilename(uploadMatch[1]);
    if (safe) {
      return `/api/uploads/thumb/${encodeURIComponent(safe)}?w=${width}`;
    }
  }

  if (trimmed.includes('image.tmdb.org/t/p/')) {
    return trimmed.replace(/\/t\/p\/(?:original|w\d+)\//, '/t/p/w185/');
  }

  return trimmed;
}

/** Delete cached thumbnails for a given local uploaded filename (best effort). */
export function deleteThumbnailsForFile(rawFilename: string, widths: number[] = [SHELF_THUMB_WIDTH]): void {
  const safe = sanitizeUploadFilename(rawFilename);
  if (!safe) return;
  for (const w of widths) {
    const cachePath = getThumbCachePath(safe, w);
    if (fs.existsSync(cachePath)) {
      try {
        fs.unlinkSync(cachePath);
      } catch {
        // ignore
      }
    }
  }
}
