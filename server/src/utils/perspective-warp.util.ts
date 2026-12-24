export interface Point2D {
  x: number;
  y: number;
}

export type Quad2D = [Point2D, Point2D, Point2D, Point2D]; // TL, TR, BR, BL

/**
 * Solve an 8x8 linear system (Gaussian elimination with partial pivoting)
 * to compute the 3x3 projective homography matrix H mapping dst -> src.
 * Using the inverse map (dst -> src) enables clean bilinear sampling
 * when rectifying an angled quadrilateral into a flat rectangle.
 */
export function solveHomography(src: Quad2D, dst: Quad2D): number[] | null {
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const sx = src[i].x;
    const sy = src[i].y;
    const dx = dst[i].x;
    const dy = dst[i].y;

    A.push([dx, dy, 1, 0, 0, 0, -dx * sx, -dy * sx]);
    b.push(sx);
    A.push([0, 0, 0, dx, dy, 1, -dx * sy, -dy * sy]);
    b.push(sy);
  }

  const n = 8;
  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(A[col][col]);
    for (let row = col + 1; row < n; row++) {
      const val = Math.abs(A[row][col]);
      if (val > maxVal) {
        maxVal = val;
        pivotRow = row;
      }
    }
    if (maxVal < 1e-10) return null;

    if (pivotRow !== col) {
      [A[col], A[pivotRow]] = [A[pivotRow], A[col]];
      [b[col], b[pivotRow]] = [b[pivotRow], b[col]];
    }

    const pivot = A[col][col];
    for (let row = col + 1; row < n; row++) {
      const factor = A[row][col] / pivot;
      for (let k = col; k < n; k++) {
        A[row][k] -= factor * A[col][k];
      }
      b[row] -= factor * b[col];
    }
  }

  const h = new Array<number>(n).fill(0);
  for (let row = n - 1; row >= 0; row--) {
    let sum = b[row];
    for (let k = row + 1; k < n; k++) {
      sum -= A[row][k] * h[k];
    }
    h[row] = sum / A[row][row];
  }

  return [...h, 1];
}

export function applyHomography(H: number[], x: number, y: number): Point2D {
  const denom = H[6] * x + H[7] * y + H[8];
  return {
    x: (H[0] * x + H[1] * y + H[2]) / denom,
    y: (H[3] * x + H[4] * y + H[5]) / denom,
  };
}

/**
 * Rectify a 4-corner quadrilateral from a raw RGBA pixel buffer onto a flat
 * dstW x dstH RGBA buffer using bilinear interpolation.
 */
export function warpQuadRgba(
  srcData: Uint8Array | Uint8ClampedArray,
  srcW: number,
  srcH: number,
  corners: Quad2D,
  dstW: number,
  dstH: number
): Buffer | null {
  const dstCorners: Quad2D = [
    { x: 0, y: 0 },
    { x: dstW - 1, y: 0 },
    { x: dstW - 1, y: dstH - 1 },
    { x: 0, y: dstH - 1 },
  ];

  const H = solveHomography(corners, dstCorners);
  if (!H) return null;

  const out = Buffer.alloc(dstW * dstH * 4);
  for (let dy = 0; dy < dstH; dy++) {
    for (let dx = 0; dx < dstW; dx++) {
      const denom = H[6] * dx + H[7] * dy + H[8];
      const sx = (H[0] * dx + H[1] * dy + H[2]) / denom;
      const sy = (H[3] * dx + H[4] * dy + H[5]) / denom;

      const clampedX = Math.max(0, Math.min(srcW - 1.0001, sx));
      const clampedY = Math.max(0, Math.min(srcH - 1.0001, sy));
      const x0 = Math.floor(clampedX);
      const y0 = Math.floor(clampedY);
      const fx = clampedX - x0;
      const fy = clampedY - y0;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = i00 + 4;
      const i01 = i00 + srcW * 4;
      const i11 = i01 + 4;

      const outIdx = (dy * dstW + dx) * 4;
      out[outIdx] = Math.round(
        srcData[i00] * w00 + srcData[i10] * w10 + srcData[i01] * w01 + srcData[i11] * w11
      );
      out[outIdx + 1] = Math.round(
        srcData[i00 + 1] * w00 + srcData[i10 + 1] * w10 + srcData[i01 + 1] * w01 + srcData[i11 + 1] * w11
      );
      out[outIdx + 2] = Math.round(
        srcData[i00 + 2] * w00 + srcData[i10 + 2] * w10 + srcData[i01 + 2] * w01 + srcData[i11 + 2] * w11
      );
      out[outIdx + 3] = 255;
    }
  }

  return out;
}

/**
 * Compute crisp output dimensions for an extracted side honoring the quad aspect ratio.
 */
export function computeOutputDimensions(
  corners: Quad2D,
  srcW: number,
  srcH: number,
  label: string
): { width: number; height: number } {
  const isSpine = label.toLowerCase().includes('spine');
  const dist = (a: Point2D, b: Point2D) =>
    Math.hypot((b.x - a.x) * srcW, (b.y - a.y) * srcH);

  const avgW = (dist(corners[0], corners[1]) + dist(corners[3], corners[2])) / 2;
  const avgH = (dist(corners[0], corners[3]) + dist(corners[1], corners[2])) / 2;
  const safeAspect = avgH > 1 ? Math.max(0.05, Math.min(4.0, avgW / avgH)) : isSpine ? 0.14 : 0.75;

  if (isSpine) {
    const height = 1200;
    const width = Math.max(96, Math.min(240, Math.round(height * safeAspect)));
    return { width, height };
  }

  if (safeAspect >= 1) {
    const width = 1200;
    const height = Math.max(240, Math.min(1200, Math.round(width / safeAspect)));
    return { width, height };
  }

  const height = 1200;
  const width = Math.max(240, Math.min(1000, Math.round(height * safeAspect)));
  return { width, height };
}
