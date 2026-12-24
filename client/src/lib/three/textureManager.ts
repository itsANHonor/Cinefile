import * as THREE from 'three';
import { BoundedLruCache } from './lruCache';

export type TextureLodTier = 'shelf' | 'inspector';

const MAX_CACHE_ENTRIES = 220;
const MAX_CACHE_BYTES = 160 * 1024 * 1024; // ~160MB GPU texture budget

function toCorsSafeTextureUrl(url: string): string {
  if (!/^https?:\/\//i.test(url)) return url;
  try {
    const parsed = new URL(url);
    if (typeof window !== 'undefined' && parsed.origin === window.location.origin) {
      return url;
    }
    // Separate HTTP cache entry from non-CORS <img> tags so CDNs like TMDb/BunnyCDN
    // (which omit `Vary: Origin` and `Access-Control-Allow-Origin` on non-CORS responses)
    // always receive `Origin` and reply with `Access-Control-Allow-Origin: *`.
    if (!parsed.searchParams.has('_cf_cors')) {
      parsed.searchParams.set('_cf_cors', '1');
    }
    return parsed.toString();
  } catch {
    return url;
  }
}

function estimateTextureBytes(tex: THREE.Texture): number {
  const img = tex.image as { width?: number; height?: number } | undefined;
  const w = img?.width || 256;
  const h = img?.height || 384;
  // RGBA8 + ~33% mipmap overhead
  return Math.round(w * h * 4 * 1.33);
}

class TextureManager {
  private readonly cache: BoundedLruCache<THREE.Texture>;
  private readonly inFlight = new Map<string, Promise<THREE.Texture | null>>();
  private readonly failedUrls = new Set<string>();
  private readonly loader: THREE.TextureLoader;

  constructor() {
    this.loader = new THREE.TextureLoader();
    this.loader.setCrossOrigin('anonymous');
    this.cache = new BoundedLruCache<THREE.Texture>(
      MAX_CACHE_ENTRIES,
      MAX_CACHE_BYTES,
      (_key, tex) => {
        tex.dispose();
      }
    );
  }

  private keyFor(url: string, tier: TextureLodTier): string {
    return `${tier}:${url}`;
  }

  getCached(url: string, tier: TextureLodTier = 'shelf'): THREE.Texture | undefined {
    return this.cache.get(this.keyFor(url, tier));
  }

  /**
   * Load and ref-count a texture URL at the requested LOD tier.
   * Gracefully returns null if CORS or network loading fails.
   */
  async acquire(
    url: string,
    tier: TextureLodTier = 'shelf',
    signal?: AbortSignal
  ): Promise<THREE.Texture | null> {
    if (!url || signal?.aborted || this.failedUrls.has(url)) return null;
    const key = this.keyFor(url, tier);

    const existing = this.cache.acquire(key);
    if (existing) return existing;

    let promise = this.inFlight.get(key);
    if (!promise) {
      const fetchUrl = toCorsSafeTextureUrl(url);
      promise = new Promise<THREE.Texture | null>((resolve) => {
        this.loader.load(
          fetchUrl,
          (tex) => {
            tex.colorSpace = THREE.SRGBColorSpace;
            tex.anisotropy = tier === 'inspector' ? 4 : 2;
            tex.needsUpdate = true;
            this.inFlight.delete(key);
            this.cache.set(key, tex, estimateTextureBytes(tex), 0);
            resolve(tex);
          },
          undefined,
          () => {
            this.inFlight.delete(key);
            // Allow retries later only if transient, but avoid hammering broken hosts
            this.failedUrls.add(url);
            resolve(null);
          }
        );
      });
      this.inFlight.set(key, promise);
    }

    const loaded = await promise;
    if (!loaded) return null;
    if (signal?.aborted) return null;
    return this.cache.acquire(key) ?? loaded;
  }

  /** Register a procedurally generated CanvasTexture under the same LRU VRAM budget. */
  registerProcedural(key: string, texture: THREE.CanvasTexture, initialRefs = 1): THREE.CanvasTexture {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    this.cache.set(`proc:${key}`, texture, estimateTextureBytes(texture), initialRefs);
    return texture;
  }

  acquireProcedural(key: string): THREE.Texture | undefined {
    return this.cache.acquire(`proc:${key}`);
  }

  releaseProcedural(key: string): void {
    this.cache.release(`proc:${key}`);
  }

  release(url: string, tier: TextureLodTier = 'shelf'): void {
    this.cache.release(this.keyFor(url, tier));
  }

  stats() {
    return {
      entries: this.cache.size,
      bytes: this.cache.bytes,
      inFlight: this.inFlight.size,
    };
  }

  clear(): void {
    this.inFlight.clear();
    this.cache.clear();
  }
}

export const textureManager = new TextureManager();
