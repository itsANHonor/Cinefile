import { describe, expect, it } from 'vitest';
import {
  analyzeCoverRgba,
  classifyGalleryRgba,
  detectBakedInHeader,
} from './packshot-analyzer.service';

function createRgba(w: number, h: number, r = 255, g = 255, b = 255, a = 255): Uint8Array {
  const buf = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    buf[i * 4] = r;
    buf[i * 4 + 1] = g;
    buf[i * 4 + 2] = b;
    buf[i * 4 + 3] = a;
  }
  return buf;
}

function setPx(buf: Uint8Array, w: number, x: number, y: number, r: number, g: number, b: number, a = 255) {
  const i = (y * w + x) * 4;
  buf[i] = r;
  buf[i + 1] = g;
  buf[i + 2] = b;
  buf[i + 3] = a;
}

describe('packshot-analyzer.service', () => {
  it('detects a left-spine 3D angled studio packshot with white background and floor reflection', () => {
    const w = 320;
    const h = 400;
    const buf = createRgba(w, h, 255, 255, 255, 255);

    // Draw Avatar-style angled box:
    // Left spine x: [28..64], top slopes up-right from y=58 to y=28, bottom slopes down-right from y=310 to y=334
    for (let x = 28; x <= 64; x++) {
      const t = (x - 28) / (64 - 28);
      const yt = Math.round(58 + (28 - 58) * t);
      const yb = Math.round(310 + (334 - 310) * t);
      for (let y = yt; y <= yb; y++) {
        setPx(buf, w, x, y, 25, 40, 75);
      }
    }
    // Front cover x: [65..292], flat-ish top y=28, bottom y=334
    for (let x = 65; x <= 292; x++) {
      for (let y = 28; y <= 334; y++) {
        setPx(buf, w, x, y, 10, 12, 18);
      }
    }

    // Add a floor reflection band below a 4px white gap (y=340..366)
    for (let x = 28; x <= 292; x++) {
      for (let y = 340; y <= 366; y++) {
        setPx(buf, w, x, y, 200, 205, 212);
      }
    }

    const res = analyzeCoverRgba(buf, w, h);
    expect(res.archetype).toBe('angled_packshot_3d');
    expect(res.spineSide).toBe('left');
    expect(res.confidence === 'high' || res.confidence === 'medium').toBe(true);
    expect(res.reflectionCutY).not.toBeNull();
    expect(res.faces.map((f) => f.label)).toEqual(['Front', 'Spine']);
    expect(res.packshotVertices).toHaveLength(6);
    // Crease x should land close to 64/320 = 0.2
    const creaseX = res.packshotVertices![1].x;
    expect(creaseX).toBeGreaterThan(0.16);
    expect(creaseX).toBeLessThan(0.24);
  });

  it('splits a flat full-wrap [Back | Spine | Front] scan at vertical fold creases', () => {
    const w = 420;
    const h = 260;
    const buf = createRgba(w, h, 255, 255, 255, 255);

    // Back panel (18..194), Spine (195..225), Front (226..402)
    for (let y = 16; y <= 244; y++) {
      for (let x = 18; x <= 194; x++) setPx(buf, w, x, y, 25, 30, 42);
      for (let x = 195; x <= 225; x++) setPx(buf, w, x, y, 160, 175, 195);
      for (let x = 226; x <= 402; x++) setPx(buf, w, x, y, 20, 45, 95);
    }

    const res = analyzeCoverRgba(buf, w, h);
    expect(res.archetype).toBe('flat_full_wrap');
    expect(res.faces.map((f) => f.label)).toEqual(['Back', 'Spine', 'Front']);
    expect(res.faces[1].corners[0].x).toBeCloseTo(195 / w, 1);
    expect(res.faces[1].corners[1].x).toBeCloseTo(225 / w, 1);
  });

  it('detects baked-in Blu-ray and 4K UHD top headers', () => {
    const w = 200;
    const h = 280;
    const blurayBuf = createRgba(w, h, 20, 20, 25);
    for (let y = 0; y < 24; y++) {
      for (let x = 0; x < w; x++) setPx(blurayBuf, w, x, y, 18, 92, 205);
    }
    const bd = detectBakedInHeader(blurayBuf, w, h, { xL: 0, xR: w - 1, yT: 0, yB: h - 1 });
    expect(bd.kind).toBe('bluray');

    const uhdBuf = createRgba(w, h, 80, 90, 110);
    for (let y = 0; y < 24; y++) {
      for (let x = 0; x < w; x++) {
        const isPill = x >= 68 && x <= 132 && y >= 6 && y <= 18;
        setPx(uhdBuf, w, x, y, isPill ? 248 : 10, isPill ? 248 : 10, isPill ? 248 : 10);
      }
    }
    const uhd = detectBakedInHeader(uhdBuf, w, h, { xL: 0, xR: w - 1, yT: 0, yB: h - 1 });
    expect(uhd.kind).toBe('uhd');
  });

  it('classifies an Amazon Back cover containing a UPC barcode patch', () => {
    const w = 200;
    const h = 260;
    const buf = createRgba(w, h, 25, 25, 35);
    // White barcode rectangle with crisp vertical bars in bottom-right
    for (let y = 195; y <= 235; y++) {
      for (let x = 115; x <= 182; x++) {
        const isBar = (x - 115) >= 4 && (x - 115) <= 63 && ((x - 115) % 3 === 0);
        setPx(buf, w, x, y, isBar ? 15 : 248, isBar ? 15 : 248, isBar ? 15 : 248);
      }
    }
    const cls = classifyGalleryRgba(buf, w, h, 3);
    expect(cls.suggestedLabel).toBe('Back');
    expect(cls.confidence).toBe('high');
  });

  it('classifies a circular disc silhouette on white studio background as Disc', () => {
    const w = 220;
    const h = 220;
    const buf = createRgba(w, h, 255, 255, 255);
    const cx = 110;
    const cy = 110;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const d = Math.hypot(x - cx, y - cy);
        if (d <= 85 && d >= 14) {
          setPx(buf, w, x, y, 40, 120, 200);
        }
      }
    }
    const cls = classifyGalleryRgba(buf, w, h, 2);
    expect(cls.suggestedLabel).toBe('Disc');
  });
});
