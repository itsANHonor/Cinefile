import { describe, expect, it } from 'vitest';
import {
  applyHomography,
  computeOutputDimensions,
  Quad2D,
  solveHomography,
  warpQuadRgba,
} from './perspective-warp.util';

describe('perspective-warp.util', () => {
  it('solves identity homography accurately', () => {
    const quad: Quad2D = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 150 },
      { x: 0, y: 150 },
    ];
    const H = solveHomography(quad, quad);
    expect(H).not.toBeNull();
    const p = applyHomography(H!, 42, 77);
    expect(p.x).toBeCloseTo(42, 4);
    expect(p.y).toBeCloseTo(77, 4);
  });

  it('warps a synthetic skewed quad back to a flat solid-color rectangle', () => {
    const w = 120;
    const h = 120;
    const src = new Uint8ClampedArray(w * h * 4);
    // Paint background white
    src.fill(255);
    // Paint a flat red rectangle inside [30..90, 20..100]
    for (let y = 20; y <= 100; y++) {
      for (let x = 30; x <= 90; x++) {
        const i = (y * w + x) * 4;
        src[i] = 220;
        src[i + 1] = 20;
        src[i + 2] = 40;
        src[i + 3] = 255;
      }
    }

    const out = warpQuadRgba(
      src,
      w,
      h,
      [
        { x: 32, y: 22 },
        { x: 88, y: 22 },
        { x: 88, y: 98 },
        { x: 32, y: 98 },
      ],
      40,
      60
    );
    expect(out).not.toBeNull();
    // Sample center pixel
    const ci = (30 * 40 + 20) * 4;
    expect(out![ci]).toBe(220);
    expect(out![ci + 1]).toBe(20);
    expect(out![ci + 2]).toBe(40);
    expect(out![ci + 3]).toBe(255);
  });

  it('computes spine-proportioned and front-proportioned output dimensions', () => {
    const spineDims = computeOutputDimensions(
      [
        { x: 0.1, y: 0.1 },
        { x: 0.18, y: 0.12 },
        { x: 0.18, y: 0.9 },
        { x: 0.1, y: 0.92 },
      ],
      1000,
      1000,
      'Spine'
    );
    expect(spineDims.height).toBe(1200);
    expect(spineDims.width).toBeGreaterThanOrEqual(96);
    expect(spineDims.width).toBeLessThanOrEqual(240);

    const frontDims = computeOutputDimensions(
      [
        { x: 0.2, y: 0.1 },
        { x: 0.8, y: 0.1 },
        { x: 0.8, y: 0.9 },
        { x: 0.2, y: 0.9 },
      ],
      1000,
      1000,
      'Front'
    );
    expect(frontDims.height).toBe(1200);
    expect(frontDims.width).toBe(900);
  });
});
