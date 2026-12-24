import { describe, expect, it } from 'vitest';
import {
  getShelfThumbnailUrl,
  sanitizeUploadFilename,
} from '../src/services/thumbnail.service';

describe('thumbnail.service', () => {
  it('sanitizes valid upload filenames and rejects path traversal attempts', () => {
    expect(sanitizeUploadFilename('cover-123.jpg')).toBe('cover-123.jpg');
    expect(sanitizeUploadFilename('my_photo.webp')).toBe('my_photo.webp');
    expect(sanitizeUploadFilename('../secret.db')).toBeNull();
    expect(sanitizeUploadFilename('sub/file.jpg')).toBeNull();
    expect(sanitizeUploadFilename('..\\win.ini')).toBeNull();
    expect(sanitizeUploadFilename('%2e%2e%2fsecret')).toBeNull();
    expect(sanitizeUploadFilename('')).toBeNull();
  });

  it('rewrites local uploads and TMDb posters to shelf-LOD thumbnail URLs', () => {
    expect(getShelfThumbnailUrl('/uploads/abc_123.jpg')).toBe(
      '/api/uploads/thumb/abc_123.jpg?w=256'
    );
    expect(getShelfThumbnailUrl('https://image.tmdb.org/t/p/w500/poster.jpg')).toBe(
      'https://image.tmdb.org/t/p/w185/poster.jpg'
    );
    expect(getShelfThumbnailUrl('https://image.tmdb.org/t/p/original/poster.jpg')).toBe(
      'https://image.tmdb.org/t/p/w185/poster.jpg'
    );
    expect(getShelfThumbnailUrl('https://example.com/custom.jpg')).toBe(
      'https://example.com/custom.jpg'
    );
    expect(getShelfThumbnailUrl(null)).toBeNull();
  });
});
