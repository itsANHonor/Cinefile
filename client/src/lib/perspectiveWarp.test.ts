import { describe, expect, it } from 'vitest';
import { applyHomography, solveHomography } from './perspectiveWarp';

describe('perspectiveWarp homography', () => {
  it('maps all 4 destination rectangle corners exactly back to source quad corners', () => {
    const src: [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }] = [
      { x: 120, y: 40 },
      { x: 480, y: 75 },
      { x: 460, y: 690 },
      { x: 95, y: 650 },
    ];
    const dst: [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }] = [
      { x: 0, y: 0 },
      { x: 300, y: 0 },
      { x: 300, y: 450 },
      { x: 0, y: 450 },
    ];

    const H = solveHomography(src, dst);
    expect(H).not.toBeNull();
    for (let i = 0; i < 4; i++) {
      const mapped = applyHomography(H!, dst[i].x, dst[i].y);
      expect(mapped.x).toBeCloseTo(src[i].x, 4);
      expect(mapped.y).toBeCloseTo(src[i].y, 4);
    }
  });
});
