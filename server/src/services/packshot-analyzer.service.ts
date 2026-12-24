import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import crypto from 'crypto';
import axios from 'axios';
import {
  Point2D,
  Quad2D,
  computeOutputDimensions,
  warpQuadRgba,
} from '../utils/perspective-warp.util';
import { coverScraperService, isPrivateOrLoopbackHost } from './cover-scraper.service';
import { getOrCreateShelfThumbnail } from './thumbnail.service';

export type CoverArchetype =
  | 'angled_packshot_3d'
  | 'flat_full_wrap'
  | 'flat_single_side'
  | 'flat_spine'
  | 'overview'
  | 'unknown';

export type ConfidenceLevel = 'high' | 'medium' | 'low';

export interface DetectedFace {
  id: string;
  label: string;
  corners: Quad2D; // Normalized [0..1] TL, TR, BR, BL
  includeByDefault: boolean;
}

export interface CoverAnalysisResult {
  localUrl?: string;
  width: number;
  height: number;
  archetype: CoverArchetype;
  confidence: ConfidenceLevel;
  score: number;
  spineSide?: 'left' | 'right' | null;
  hasBakedInHeader: 'bluray' | 'uhd' | null;
  headerCutoffY: number | null; // Normalized [0..1]
  trimRect: { x: number; y: number; w: number; h: number }; // Normalized [0..1]
  reflectionCutY: number | null; // Normalized [0..1]
  faces: DetectedFace[];
  /** Shared 6-vertex packshot skeleton (TL, TC, TR, BR, BC, BL) when archetype === 'angled_packshot_3d'. */
  packshotVertices?: [Point2D, Point2D, Point2D, Point2D, Point2D, Point2D];
}

export interface GalleryClassification {
  suggestedLabel: string;
  confidence: ConfidenceLevel;
  detectedArchetype: CoverArchetype;
  reason: string;
}

export interface ExtractFaceInput {
  label: string;
  corners: Quad2D; // Normalized [0..1] TL, TR, BR, BL
  cropTopRatio?: number; // Optional baked-in header strip removal [0..0.2]
}

export interface ExtractedSideOutput {
  url: string;
  label: string;
  filename: string;
  width: number;
  height: number;
}

interface BgColor {
  r: number;
  g: number;
  b: number;
  isTransparent: boolean;
  uniformity: number; // 0..1
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function colorDist(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
  return Math.sqrt((r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2);
}

/**
 * Sample border pixels to detect a uniform studio background (white, black, neutral gray, or transparent).
 */
function detectStudioBackground(data: Uint8Array, w: number, h: number): BgColor {
  const samples: Array<{ r: number; g: number; b: number; a: number }> = [];
  const stepX = Math.max(1, Math.floor(w / 48));
  const stepY = Math.max(1, Math.floor(h / 48));

  const pushPx = (x: number, y: number) => {
    const idx = (y * w + x) * 4;
    samples.push({ r: data[idx], g: data[idx + 1], b: data[idx + 2], a: data[idx + 3] });
  };

  for (let x = 0; x < w; x += stepX) {
    pushPx(x, 0);
    pushPx(x, h - 1);
  }
  for (let y = 1; y < h - 1; y += stepY) {
    pushPx(0, y);
    pushPx(w - 1, y);
  }

  const transparentRatio = samples.filter((s) => s.a < 40).length / Math.max(1, samples.length);
  if (transparentRatio > 0.5) {
    return { r: 255, g: 255, b: 255, isTransparent: true, uniformity: transparentRatio };
  }

  // Compute median color across border samples for robustness against small shadows/logos
  const rs = samples.map((s) => s.r).sort((a, b) => a - b);
  const gs = samples.map((s) => s.g).sort((a, b) => a - b);
  const bs = samples.map((s) => s.b).sort((a, b) => a - b);
  const mid = Math.floor(samples.length / 2);
  const medR = rs[mid] ?? 255;
  const medG = gs[mid] ?? 255;
  const medB = bs[mid] ?? 255;

  const matching = samples.filter((s) => colorDist(s.r, s.g, s.b, medR, medG, medB) <= 28).length;
  const uniformity = matching / Math.max(1, samples.length);

  return { r: medR, g: medG, b: medB, isTransparent: false, uniformity };
}

/**
 * Flood-fill from all 4 image edges to build a foreground mask (1 = foreground, 0 = background).
 */
function buildForegroundMask(
  data: Uint8Array,
  w: number,
  h: number,
  bg: BgColor,
  tolerance = 26
): Uint8Array {
  const mask = new Uint8Array(w * h);
  mask.fill(1);

  if (bg.uniformity < 0.65) {
    // Non-uniform background (real tabletop/full-bleed cover): treat whole image as foreground
    return mask;
  }

  const isBgPixel = (idx4: number): boolean => {
    if (bg.isTransparent) return data[idx4 + 3] < 45;
    return colorDist(data[idx4], data[idx4 + 1], data[idx4 + 2], bg.r, bg.g, bg.b) <= tolerance;
  };

  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;

  const trySeed = (x: number, y: number) => {
    const p = y * w + x;
    if (mask[p] === 0) return;
    if (isBgPixel(p * 4)) {
      mask[p] = 0;
      queue[tail++] = p;
    }
  };

  for (let x = 0; x < w; x++) {
    trySeed(x, 0);
    trySeed(x, h - 1);
  }
  for (let y = 1; y < h - 1; y++) {
    trySeed(0, y);
    trySeed(w - 1, y);
  }

  while (head < tail) {
    const p = queue[head++];
    const x = p % w;
    const y = (p - x) / w;

    if (x > 0 && mask[p - 1] === 1 && isBgPixel((p - 1) * 4)) {
      mask[p - 1] = 0;
      queue[tail++] = p - 1;
    }
    if (x + 1 < w && mask[p + 1] === 1 && isBgPixel((p + 1) * 4)) {
      mask[p + 1] = 0;
      queue[tail++] = p + 1;
    }
    if (y > 0 && mask[p - w] === 1 && isBgPixel((p - w) * 4)) {
      mask[p - w] = 0;
      queue[tail++] = p - w;
    }
    if (y + 1 < h && mask[p + w] === 1 && isBgPixel((p + w) * 4)) {
      mask[p + w] = 0;
      queue[tail++] = p + w;
    }
  }

  return mask;
}

/**
 * Compute foreground bounding box and optionally cut off mirrored studio floor reflections
 * at the bottom edge (e.g. fading reflection bands or thin horizontal gap).
 */
function findBboxAndTrimReflection(
  mask: Uint8Array,
  data: Uint8Array,
  w: number,
  h: number,
  bg: BgColor
): { xL: number; xR: number; yT: number; yB: number; reflectionCutY: number | null } {
  const rowCounts = new Int32Array(h);
  const colCounts = new Int32Array(w);
  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    for (let x = 0; x < w; x++) {
      if (mask[rowOff + x]) {
        rowCounts[y]++;
        colCounts[x]++;
      }
    }
  }

  const minColPx = Math.max(2, Math.floor(h * 0.03));
  const minRowPx = Math.max(2, Math.floor(w * 0.03));

  let xL = 0;
  while (xL < w - 1 && colCounts[xL] < minColPx) xL++;
  let xR = w - 1;
  while (xR > xL && colCounts[xR] < minColPx) xR--;
  let yT = 0;
  while (yT < h - 1 && rowCounts[yT] < minRowPx) yT++;
  let yB = h - 1;
  while (yB > yT && rowCounts[yB] < minRowPx) yB--;

  let reflectionCutY: number | null = null;
  const bh = yB - yT + 1;
  const bw = xR - xL + 1;

  if (bg.uniformity >= 0.7 && bh > 40 && bw > 30) {
    // 1. Check for a horizontal gap near the bottom separating main box from a floor reflection
    const scanStart = Math.max(yT + Math.floor(bh * 0.78), yT + 10);
    for (let y = yB - 2; y >= scanStart; y--) {
      if (rowCounts[y] < bw * 0.08) {
        let gapTop = y;
        while (gapTop > scanStart && rowCounts[gapTop] < bw * 0.12) gapTop--;
        if (gapTop < yB - 3 && rowCounts[gapTop] >= bw * 0.35) {
          yB = gapTop;
          reflectionCutY = yB;
          break;
        }
      }
    }

    // 2. Check for a fading low-contrast reflection band in the bottom 16% (no hard white gap)
    if (reflectionCutY === null) {
      const rowMeanDist = new Float32Array(bh);
      for (let ry = 0; ry < bh; ry++) {
        const y = yT + ry;
        let sumDist = 0;
        for (let x = xL; x <= xR; x++) {
          const i = (y * w + x) * 4;
          sumDist += colorDist(data[i], data[i + 1], data[i + 2], bg.r, bg.g, bg.b);
        }
        rowMeanDist[ry] = sumDist / bw;
      }

      const refStart = Math.floor(bh * 0.55);
      const refEnd = Math.floor(bh * 0.8);
      const sortedBody: number[] = [];
      for (let ry = refStart; ry < refEnd; ry++) sortedBody.push(rowMeanDist[ry]);
      sortedBody.sort((a, b) => a - b);
      const bodyMedian = sortedBody[Math.floor(sortedBody.length / 2)] || 0;

      if (bodyMedian > 45) {
        // Walk up from bottom while row mean contrast is below 35% of body median
        const threshold = bodyMedian * 0.35;
        let cut = yB;
        let faintRows = 0;
        for (let y = yB; y >= yT + Math.floor(bh * 0.82); y--) {
          if (rowMeanDist[y - yT] < threshold) {
            faintRows++;
            cut = y - 1;
          } else {
            break;
          }
        }
        if (faintRows >= Math.max(4, Math.floor(bh * 0.025))) {
          yB = cut;
          reflectionCutY = yB;
        }
      }
    }
  }

  return { xL, xR, yT, yB, reflectionCutY };
}

function linearRegression(xs: number[], ys: number[]): { a: number; b: number; sse: number } {
  const n = xs.length;
  if (n < 2) return { a: ys[0] ?? 0, b: 0, sse: 0 };
  let sumX = 0;
  let sumY = 0;
  let sumXX = 0;
  let sumXY = 0;
  for (let i = 0; i < n; i++) {
    sumX += xs[i];
    sumY += ys[i];
    sumXX += xs[i] * xs[i];
    sumXY += xs[i] * ys[i];
  }
  const denom = n * sumXX - sumX * sumX;
  if (Math.abs(denom) < 1e-9) {
    const a = sumY / n;
    let sse = 0;
    for (let i = 0; i < n; i++) sse += (ys[i] - a) ** 2;
    return { a, b: 0, sse };
  }
  const b = (n * sumXY - sumX * sumY) / denom;
  const a = (sumY - b * sumX) / n;
  let sse = 0;
  for (let i = 0; i < n; i++) {
    const err = ys[i] - (a + b * xs[i]);
    sse += err * err;
  }
  return { a, b, sse };
}

/**
 * Compute average vertical edge gradient magnitude at column `cx` between y0 and y1.
 * Used to snap/verify the spine-to-front fold crease on 3D angled packshots.
 */
function verticalCreaseStrength(
  data: Uint8Array,
  w: number,
  h: number,
  cx: number,
  y0: number,
  y1: number
): number {
  const x = Math.max(2, Math.min(w - 3, Math.round(cx)));
  const startY = Math.max(0, Math.round(y0));
  const endY = Math.min(h - 1, Math.round(y1));
  if (endY <= startY + 4) return 0;

  let sum = 0;
  let count = 0;
  for (let y = startY + 2; y <= endY - 2; y++) {
    const iL = (y * w + (x - 1)) * 4;
    const iR = (y * w + (x + 1)) * 4;
    const d =
      Math.abs(data[iR] - data[iL]) +
      Math.abs(data[iR + 1] - data[iL + 1]) +
      Math.abs(data[iR + 2] - data[iL + 2]);
    sum += d / 3;
    count++;
  }
  return count > 0 ? sum / count : 0;
}

/**
 * Detect baked-in Blu-ray (royal blue) or 4K UHD (black band + white pill) top headers
 * inside a cover rectangle so users can optionally strip duplicate headers.
 */
export function detectBakedInHeader(
  data: Uint8Array,
  w: number,
  h: number,
  rect: { xL: number; xR: number; yT: number; yB: number }
): { kind: 'bluray' | 'uhd' | null; cutoffY: number | null } {
  const bw = rect.xR - rect.xL + 1;
  const bh = rect.yB - rect.yT + 1;
  if (bw < 30 || bh < 60) return { kind: null, cutoffY: null };

  const stripH = Math.max(6, Math.floor(bh * 0.075));
  const yStart = rect.yT + Math.floor(bh * 0.008);
  const yEnd = Math.min(rect.yB, yStart + stripH);

  let bluePx = 0;
  let darkPx = 0;
  let whitePillPx = 0;
  let total = 0;

  for (let y = yStart; y < yEnd; y++) {
    for (let x = rect.xL + Math.floor(bw * 0.08); x <= rect.xR - Math.floor(bw * 0.08); x++) {
      const i = (y * w + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      total++;

      // Blu-ray royal blue banner
      if (b > 115 && b - r > 55 && b - g > 20) bluePx++;
      // 4K black strip with white pill in center
      if (r < 32 && g < 32 && b < 32) darkPx++;
      const relX = (x - rect.xL) / bw;
      if (relX > 0.25 && relX < 0.75 && r > 215 && g > 215 && b > 215) whitePillPx++;
    }
  }

  if (total === 0) return { kind: null, cutoffY: null };
  const blueFrac = bluePx / total;
  const darkFrac = darkPx / total;
  const pillFrac = whitePillPx / (total * 0.5);

  if (blueFrac >= 0.42) {
    return { kind: 'bluray', cutoffY: clamp01((rect.yT + bh * 0.082) / h) };
  }
  if (darkFrac >= 0.58 && pillFrac >= 0.12 && pillFrac <= 0.65) {
    return { kind: 'uhd', cutoffY: clamp01((rect.yT + bh * 0.082) / h) };
  }

  return { kind: null, cutoffY: null };
}

/**
 * Pure pixel-level analyzer for cover images (usable directly in unit tests with synthetic RGBA buffers).
 */
export function analyzeCoverRgba(
  data: Uint8Array,
  w: number,
  h: number
): CoverAnalysisResult {
  const bg = detectStudioBackground(data, w, h);
  const mask = buildForegroundMask(data, w, h, bg, 26);
  const bbox = findBboxAndTrimReflection(mask, data, w, h, bg);

  const bw = Math.max(1, bbox.xR - bbox.xL + 1);
  const bh = Math.max(1, bbox.yB - bbox.yT + 1);
  const aspect = bw / bh;

  const trimRect = {
    x: clamp01(bbox.xL / w),
    y: clamp01(bbox.yT / h),
    w: clamp01(bw / w),
    h: clamp01(bh / h),
  };
  const reflectionCutY = bbox.reflectionCutY !== null ? clamp01(bbox.reflectionCutY / h) : null;

  const defaultFrontQuad: Quad2D = [
    { x: trimRect.x, y: trimRect.y },
    { x: trimRect.x + trimRect.w, y: trimRect.y },
    { x: trimRect.x + trimRect.w, y: trimRect.y + trimRect.h },
    { x: trimRect.x, y: trimRect.y + trimRect.h },
  ];

  // 1. Flat narrow spine scan
  if (aspect < 0.28) {
    return {
      width: w,
      height: h,
      archetype: 'flat_spine',
      confidence: 'high',
      score: 0.9,
      hasBakedInHeader: null,
      headerCutoffY: null,
      trimRect,
      reflectionCutY,
      faces: [{ id: 'spine', label: 'Spine', corners: defaultFrontQuad, includeByDefault: true }],
    };
  }

  // 2. Compute column top/bottom silhouette envelopes across [xL, xR]
  const xs: number[] = [];
  const yTops: number[] = [];
  const yBots: number[] = [];

  for (let x = bbox.xL; x <= bbox.xR; x++) {
    let top = -1;
    let bot = -1;
    for (let y = bbox.yT; y <= bbox.yB; y++) {
      if (mask[y * w + x]) {
        if (top === -1) top = y;
        bot = y;
      }
    }
    if (top !== -1 && bot > top + Math.floor(bh * 0.4)) {
      xs.push(x);
      yTops.push(top);
      yBots.push(bot);
    }
  }

  // 3. Test for angled 3D studio packshot (chevron silhouette + vertical fold crease)
  if (bg.uniformity >= 0.7 && xs.length >= 40 && aspect >= 0.5 && aspect <= 1.25) {
    const singleTop = linearRegression(xs, yTops);
    const singleBot = linearRegression(xs, yBots);
    const singleRmse = Math.sqrt((singleTop.sse + singleBot.sse) / (2 * xs.length));

    const leftMinX = bbox.xL + bw * 0.05;
    const leftMaxX = bbox.xL + bw * 0.36;
    const rightMinX = bbox.xR - bw * 0.36;
    const rightMaxX = bbox.xR - bw * 0.05;

    let bestScore = -1;
    let bestSide: 'left' | 'right' = 'left';
    let bestSplitIdx = -1;
    let bestGeom: {
      lt: Point2D;
      lb: Point2D;
      ct: Point2D;
      cb: Point2D;
      rt: Point2D;
      rb: Point2D;
    } | null = null;

    const step = Math.max(1, Math.floor(xs.length / 90));
    for (let si = 6; si < xs.length - 6; si += step) {
      const cx = xs[si];
      const inLeft = cx >= leftMinX && cx <= leftMaxX;
      const inRight = cx >= rightMinX && cx <= rightMaxX;
      if (!inLeft && !inRight) continue;

      const xLSeg = xs.slice(0, si + 1);
      const yTL = yTops.slice(0, si + 1);
      const yBL = yBots.slice(0, si + 1);

      const xRSeg = xs.slice(si);
      const yTR = yTops.slice(si);
      const yBR = yBots.slice(si);

      const topL = linearRegression(xLSeg, yTL);
      const botL = linearRegression(xLSeg, yBL);
      const topR = linearRegression(xRSeg, yTR);
      const botR = linearRegression(xRSeg, yBR);

      const twoRmse = Math.sqrt((topL.sse + botL.sse + topR.sse + botR.sse) / (2 * xs.length));
      const improvement = singleRmse > 0.5 ? (singleRmse - twoRmse) / singleRmse : 0;

      // Require clear slope change at crease (classic 3D box perspective)
      const topSlopeDelta = Math.abs(topR.b - topL.b);
      const botSlopeDelta = Math.abs(botR.b - botL.b);
      const slopeSignal = topSlopeDelta + botSlopeDelta;

      // Check opposing top/bottom perspective on the spine side
      const spineTopSlope = inLeft ? topL.b : topR.b;
      const spineBotSlope = inLeft ? botL.b : botR.b;
      const opposingBonus = spineTopSlope * spineBotSlope < -0.0004 ? 0.25 : 0;

      const x0 = xs[0];
      const x1 = xs[xs.length - 1];
      const ctY = ((topL.a + topL.b * cx) + (topR.a + topR.b * cx)) / 2;
      const cbY = ((botL.a + botL.b * cx) + (botR.a + botR.b * cx)) / 2;

      const edgeGrad = verticalCreaseStrength(data, w, h, cx, ctY, cbY);
      const edgeBonus = Math.min(0.22, edgeGrad / 160);

      // Avoid picking tiny 2px rounded-corner artifacts by checking minimum spine angle
      const hasRealAngle = slopeSignal > 0.08 && singleRmse > Math.max(1.8, bh * 0.008);
      if (!hasRealAngle && edgeGrad < 26) continue;

      const score = improvement * 0.72 + opposingBonus + edgeBonus + Math.min(0.25, slopeSignal * 0.5);

      if (score > bestScore && improvement > 0.25) {
        bestScore = score;
        bestSide = inLeft ? 'left' : 'right';
        bestSplitIdx = si;
        bestGeom = {
          lt: { x: x0, y: topL.a + topL.b * x0 },
          lb: { x: x0, y: botL.a + botL.b * x0 },
          ct: { x: cx, y: ctY },
          cb: { x: cx, y: cbY },
          rt: { x: x1, y: topR.a + topR.b * x1 },
          rb: { x: x1, y: botR.a + botR.b * x1 },
        };
      }
    }

    if (bestGeom && bestSplitIdx >= 0 && bestScore >= 0.42) {
      const nPt = (p: Point2D): Point2D => ({
        x: clamp01(p.x / w),
        y: clamp01(p.y / h),
      });
      const lt = nPt(bestGeom.lt);
      const ct = nPt(bestGeom.ct);
      const rt = nPt(bestGeom.rt);
      const rb = nPt(bestGeom.rb);
      const cb = nPt(bestGeom.cb);
      const lb = nPt(bestGeom.lb);

      const spineQuad: Quad2D = bestSide === 'left' ? [lt, ct, cb, lb] : [ct, rt, rb, cb];
      const frontQuad: Quad2D = bestSide === 'left' ? [ct, rt, rb, cb] : [lt, ct, cb, lb];

      const confidence: ConfidenceLevel = bestScore >= 0.72 ? 'high' : 'medium';
      const headerRect = bestSide === 'left'
        ? {
            xL: Math.round(bestGeom.ct.x),
            xR: Math.round(bestGeom.rt.x),
            yT: Math.round(Math.min(bestGeom.ct.y, bestGeom.rt.y)),
            yB: Math.round(Math.max(bestGeom.cb.y, bestGeom.rb.y)),
          }
        : {
            xL: Math.round(bestGeom.lt.x),
            xR: Math.round(bestGeom.ct.x),
            yT: Math.round(Math.min(bestGeom.lt.y, bestGeom.ct.y)),
            yB: Math.round(Math.max(bestGeom.lb.y, bestGeom.cb.y)),
          };
      const header = detectBakedInHeader(data, w, h, headerRect);

      return {
        width: w,
        height: h,
        archetype: 'angled_packshot_3d',
        confidence,
        score: Math.min(1, Math.round(bestScore * 100) / 100),
        spineSide: bestSide,
        hasBakedInHeader: header.kind,
        headerCutoffY: header.cutoffY,
        trimRect,
        reflectionCutY,
        packshotVertices: [lt, ct, rt, rb, cb, lb],
        faces: [
          { id: 'front', label: 'Front', corners: frontQuad, includeByDefault: true },
          { id: 'spine', label: 'Spine', corners: spineQuad, includeByDefault: true },
        ],
      };
    }
  }

  // 4. Flat Full-Wrap [Back | Spine | Front] scan (landscape ~1.32 - 2.15)
  if (aspect >= 1.32 && aspect <= 2.15) {
    // Search for vertical spine fold creases around center [0.41..0.59] of trimmed bbox
    const leftFoldSearchStart = bbox.xL + Math.floor(bw * 0.41);
    const leftFoldSearchEnd = bbox.xL + Math.floor(bw * 0.495);
    const rightFoldSearchStart = bbox.xL + Math.floor(bw * 0.505);
    const rightFoldSearchEnd = bbox.xL + Math.floor(bw * 0.59);

    let xSpineL = bbox.xL + Math.floor(bw * 0.465);
    let bestLGrad = -1;
    for (let x = leftFoldSearchStart; x <= leftFoldSearchEnd; x++) {
      const g = verticalCreaseStrength(data, w, h, x, bbox.yT + bh * 0.1, bbox.yB - bh * 0.1);
      if (g > bestLGrad) {
        bestLGrad = g;
        xSpineL = x;
      }
    }

    let xSpineR = bbox.xL + Math.floor(bw * 0.535);
    let bestRGrad = -1;
    for (let x = rightFoldSearchStart; x <= rightFoldSearchEnd; x++) {
      const g = verticalCreaseStrength(data, w, h, x, bbox.yT + bh * 0.1, bbox.yB - bh * 0.1);
      if (g > bestRGrad) {
        bestRGrad = g;
        xSpineR = x;
      }
    }

    // Fallback to clean symmetrical center spine (~7% of wrap width) if creases are faint
    const spineWFrac = (xSpineR - xSpineL) / bw;
    const usedFallback = bestLGrad < 12 || bestRGrad < 12 || spineWFrac < 0.03 || spineWFrac > 0.18;
    if (usedFallback) {
      xSpineL = bbox.xL + Math.round(bw * 0.465);
      xSpineR = bbox.xL + Math.round(bw * 0.535);
    }

    const y0 = trimRect.y;
    const y1 = trimRect.y + trimRect.h;
    const nxL = trimRect.x;
    const nxSL = clamp01(xSpineL / w);
    const nxSR = clamp01(xSpineR / w);
    const nxR = trimRect.x + trimRect.w;

    const backQuad: Quad2D = [
      { x: nxL, y: y0 },
      { x: nxSL, y: y0 },
      { x: nxSL, y: y1 },
      { x: nxL, y: y1 },
    ];
    const spineQuad: Quad2D = [
      { x: nxSL, y: y0 },
      { x: nxSR, y: y0 },
      { x: nxSR, y: y1 },
      { x: nxSL, y: y1 },
    ];
    const frontQuad: Quad2D = [
      { x: nxSR, y: y0 },
      { x: nxR, y: y0 },
      { x: nxR, y: y1 },
      { x: nxSR, y: y1 },
    ];

    const header = detectBakedInHeader(data, w, h, {
      xL: xSpineR,
      xR: bbox.xR,
      yT: bbox.yT,
      yB: bbox.yB,
    });

    return {
      width: w,
      height: h,
      archetype: 'flat_full_wrap',
      confidence: usedFallback ? 'medium' : 'high',
      score: usedFallback ? 0.62 : 0.88,
      hasBakedInHeader: header.kind,
      headerCutoffY: header.cutoffY,
      trimRect,
      reflectionCutY,
      faces: [
        { id: 'back', label: 'Back', corners: backQuad, includeByDefault: true },
        { id: 'spine', label: 'Spine', corners: spineQuad, includeByDefault: true },
        { id: 'front', label: 'Front', corners: frontQuad, includeByDefault: true },
      ],
    };
  }

  // 5. Flat single side (Front or Back cover)
  if (aspect >= 0.55 && aspect <= 0.95) {
    const header = detectBakedInHeader(data, w, h, bbox);
    return {
      width: w,
      height: h,
      archetype: 'flat_single_side',
      confidence: bg.uniformity >= 0.7 ? 'high' : 'medium',
      score: 0.78,
      hasBakedInHeader: header.kind,
      headerCutoffY: header.cutoffY,
      trimRect,
      reflectionCutY,
      faces: [{ id: 'front', label: 'Front', corners: defaultFrontQuad, includeByDefault: true }],
    };
  }

  return {
    width: w,
    height: h,
    archetype: aspect > 1.2 ? 'overview' : 'unknown',
    confidence: 'low',
    score: 0.25,
    hasBakedInHeader: null,
    headerCutoffY: null,
    trimRect,
    reflectionCutY,
    faces: [{ id: 'front', label: 'Front', corners: defaultFrontQuad, includeByDefault: true }],
  };
}

/**
 * Deterministic retail gallery classifier (e.g. Amazon gallery thumbnails).
 * Detects UPC barcode + dense synopsis text (Back), circular discs (Disc),
 * widescreen stills (Overview), and 3D packshots (Front).
 */
export function classifyGalleryRgba(
  data: Uint8Array,
  w: number,
  h: number,
  galleryIndex: number
): GalleryClassification {
  if (galleryIndex === 0) {
    const analysis = analyzeCoverRgba(data, w, h);
    return {
      suggestedLabel: 'Front',
      confidence: 'high',
      detectedArchetype: analysis.archetype,
      reason:
        analysis.archetype === 'angled_packshot_3d'
          ? 'Primary angled 3D packshot'
          : 'Primary cover image',
    };
  }

  const aspect = w / Math.max(1, h);
  const bg = detectStudioBackground(data, w, h);

  // Full-bleed widescreen frames are typically movie stills / marketing banners, NOT back covers
  if (aspect > 1.45 && bg.uniformity < 0.65) {
    return {
      suggestedLabel: 'Overview',
      confidence: 'medium',
      detectedArchetype: 'overview',
      reason: 'Widescreen full-bleed image',
    };
  }

  // 1. Detect UPC barcode patch in bottom 38% (bright rectangle + high horizontal B/W edge crossings)
  const yStart = Math.floor(h * 0.62);
  let maxBarcodeScore = 0;
  const winW = Math.max(24, Math.floor(w * 0.22));
  const winH = Math.max(14, Math.floor(h * 0.09));
  const stepX = Math.max(4, Math.floor(winW / 3));
  const stepY = Math.max(3, Math.floor(winH / 2));

  for (let wy = yStart; wy + winH < h; wy += stepY) {
    for (let wx = Math.floor(w * 0.05); wx + winW < Math.floor(w * 0.95); wx += stepX) {
      let brightCount = 0;
      let transitions = 0;
      let pxCount = 0;
      for (let y = wy; y < wy + winH; y += 2) {
        let prevDark = false;
        for (let x = wx; x < wx + winW; x++) {
          const i = (y * w + x) * 4;
          const lum = (data[i] + data[i + 1] + data[i + 2]) / 3;
          const isDark = lum < 95;
          if (lum > 180) brightCount++;
          if (x > wx && isDark !== prevDark) transitions++;
          prevDark = isDark;
          pxCount++;
        }
      }
      const brightFrac = brightCount / Math.max(1, pxCount);
      const transPerRow = transitions / Math.max(1, Math.ceil(winH / 2));
      if (brightFrac >= 0.35 && brightFrac <= 0.85 && transPerRow >= 14) {
        const score = transPerRow * brightFrac;
        if (score > maxBarcodeScore) maxBarcodeScore = score;
      }
    }
  }

  if (maxBarcodeScore >= 8) {
    return {
      suggestedLabel: 'Back',
      confidence: 'high',
      detectedArchetype: 'flat_single_side',
      reason: 'UPC barcode pattern detected',
    };
  }

  // 2. Detect circular optical disc on uniform studio background
  if (bg.uniformity >= 0.72) {
    const mask = buildForegroundMask(data, w, h, bg, 24);
    const bbox = findBboxAndTrimReflection(mask, data, w, h, bg);
    const bw = bbox.xR - bbox.xL + 1;
    const bh = bbox.yB - bbox.yT + 1;
    const bAspect = bw / Math.max(1, bh);

    if (bAspect >= 0.88 && bAspect <= 1.14) {
      let fgArea = 0;
      for (let y = bbox.yT; y <= bbox.yB; y++) {
        for (let x = bbox.xL; x <= bbox.xR; x++) {
          if (mask[y * w + x]) fgArea++;
        }
      }
      const fillRatio = fgArea / Math.max(1, bw * bh);
      // Circle fills pi/4 = 0.785 of its bounding square (with small center spindle hole ~0.74-0.82)
      const cx = Math.round((bbox.xL + bbox.xR) / 2);
      const cy = Math.round((bbox.yT + bbox.yB) / 2);
      const centerIdx = (cy * w + cx) * 4;
      const centerLooksBg =
        bg.isTransparent
          ? data[centerIdx + 3] < 60
          : colorDist(data[centerIdx], data[centerIdx + 1], data[centerIdx + 2], bg.r, bg.g, bg.b) <= 32;

      if (fillRatio >= 0.68 && fillRatio <= 0.84 && centerLooksBg) {
        return {
          suggestedLabel: 'Disc',
          confidence: 'medium',
          detectedArchetype: 'unknown',
          reason: 'Circular disc silhouette detected',
        };
      }
    }
  }

  return {
    suggestedLabel: `Gallery ${galleryIndex + 1}`,
    confidence: 'low',
    detectedArchetype: analyzeCoverRgba(data, w, h).archetype,
    reason: 'General gallery image',
  };
}

async function loadLocalOrRemoteBuffer(sourceUrl: string): Promise<{ buffer: Buffer; localUrl?: string }> {
  const trimmed = sourceUrl.trim();
  if (trimmed.startsWith('/uploads/')) {
    const uploadDir = path.resolve(process.env.UPLOAD_DIR || './uploads');
    const filename = path.basename(trimmed.slice('/uploads/'.length).split('?')[0]);
    const fullPath = path.resolve(uploadDir, filename);
    if (!fullPath.startsWith(uploadDir + path.sep)) {
      throw new Error('Invalid local upload path');
    }
    const buffer = await fs.promises.readFile(fullPath);
    return { buffer, localUrl: `/uploads/${filename}` };
  }

  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Unsupported URL protocol');
  }
  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    throw new Error('Blocked private or loopback image URL');
  }

  const saved = await coverScraperService.downloadCoverToUploads(trimmed);
  const uploadDir = path.resolve(process.env.UPLOAD_DIR || './uploads');
  const fullPath = path.resolve(uploadDir, saved.filename);
  const buffer = await fs.promises.readFile(fullPath);
  return { buffer, localUrl: saved.url };
}

export async function analyzeCoverImage(sourceUrl: string): Promise<CoverAnalysisResult> {
  const { buffer, localUrl } = await loadLocalOrRemoteBuffer(sourceUrl);
  const meta = await sharp(buffer).metadata();
  const origW = meta.width || 0;
  const origH = meta.height || 0;
  if (origW < 20 || origH < 20) {
    throw new Error('Image dimensions too small to analyze');
  }

  // Downsample to <= 480px on longest side for fast deterministic CV (~25-60ms)
  const { data, info } = await sharp(buffer)
    .rotate()
    .resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const result = analyzeCoverRgba(data, info.width, info.height);
  return {
    ...result,
    localUrl,
    width: origW,
    height: origH,
  };
}

export async function classifyGalleryThumbnailUrl(
  thumbUrl: string,
  galleryIndex: number
): Promise<GalleryClassification> {
  if (galleryIndex === 0) {
    return {
      suggestedLabel: 'Front',
      confidence: 'high',
      detectedArchetype: 'unknown',
      reason: 'Primary gallery image',
    };
  }
  try {
    const parsed = new URL(thumbUrl);
    if (isPrivateOrLoopbackHost(parsed.hostname)) {
      throw new Error('Blocked host');
    }
    const res = await axios.get(parsed.toString(), {
      responseType: 'arraybuffer',
      timeout: 3500,
      maxContentLength: 3 * 1024 * 1024,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      },
    });
    const { data, info } = await sharp(Buffer.from(res.data))
      .rotate()
      .resize({ width: 280, height: 280, fit: 'inside', withoutEnlargement: true })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    return classifyGalleryRgba(data, info.width, info.height, galleryIndex);
  } catch {
    return {
      suggestedLabel: galleryIndex === 1 ? 'Back' : `Gallery ${galleryIndex + 1}`,
      confidence: 'low',
      detectedArchetype: 'unknown',
      reason: 'Fallback label (thumbnail analysis unavailable)',
    };
  }
}

/**
 * Extract one or more rectified flat side textures from a full-res source image
 * using server-side projective homography and save them to UPLOAD_DIR with pre-warmed thumbs.
 */
export async function extractRectifiedSides(
  sourceUrl: string,
  faces: ExtractFaceInput[]
): Promise<ExtractedSideOutput[]> {
  if (!Array.isArray(faces) || faces.length === 0) {
    throw new Error('At least one face is required');
  }

  const { buffer } = await loadLocalOrRemoteBuffer(sourceUrl);
  const { data: srcData, info } = await sharp(buffer)
    .rotate()
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const uploadDir = path.resolve(process.env.UPLOAD_DIR || './uploads');
  await fs.promises.mkdir(uploadDir, { recursive: true });

  const outputs: ExtractedSideOutput[] = [];

  for (const face of faces.slice(0, 6)) {
    const label = (face.label || 'Front').trim().slice(0, 80);
    if (!Array.isArray(face.corners) || face.corners.length !== 4) {
      throw new Error(`Invalid corners for ${label}`);
    }

    const pxCorners: Quad2D = face.corners.map((c) => ({
      x: clamp01(Number(c.x)) * (info.width - 1),
      y: clamp01(Number(c.y)) * (info.height - 1),
    })) as Quad2D;

    const dims = computeOutputDimensions(face.corners, info.width, info.height, label);
    const warped = warpQuadRgba(srcData, info.width, info.height, pxCorners, dims.width, dims.height);
    if (!warped) {
      throw new Error(`Could not compute perspective warp for ${label}`);
    }

    let pipeline = sharp(warped, {
      raw: { width: dims.width, height: dims.height, channels: 4 },
    });

    const cropTopRatio =
      typeof face.cropTopRatio === 'number' && face.cropTopRatio > 0 && face.cropTopRatio < 0.22
        ? face.cropTopRatio
        : 0;
    let outW = dims.width;
    let outH = dims.height;
    if (cropTopRatio > 0) {
      const topPx = Math.round(dims.height * cropTopRatio);
      const remainH = Math.max(40, dims.height - topPx);
      pipeline = pipeline.extract({ left: 0, top: topPx, width: dims.width, height: remainH });
      outH = remainH;
    }

    const randomId = crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${crypto.randomBytes(12).toString('hex')}`;
    const filename = `${randomId}.jpg`;
    const outputPath = path.join(uploadDir, filename);

    await pipeline.jpeg({ quality: 92, mozjpeg: true }).toFile(outputPath);

    try {
      await getOrCreateShelfThumbnail(filename);
    } catch {
      // non-fatal; thumbnail will lazily generate on first shelf load
    }

    outputs.push({
      url: `/uploads/${filename}`,
      label,
      filename,
      width: outW,
      height: outH,
    });
  }

  return outputs;
}
