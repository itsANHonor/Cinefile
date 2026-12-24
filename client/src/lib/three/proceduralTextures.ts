import * as THREE from 'three';
import { CASE_PRESETS, CaseType } from '../casePresets';
import { DEFAULT_SPINE_COLOR, getContrastColor } from '../spineColors';

export interface ProceduralSpineInput {
  title: string;
  caseType: CaseType;
  formats?: string[];
  spineColor?: string | null;
  spineColorAccent?: string | null;
  caseColor?: string | null;
  releaseYear?: number | null;
  resolution?: 'shelf' | 'inspector';
}

export interface ProceduralBackCoverInput {
  title: string;
  synopsis?: string | null;
  director?: string | null;
  releaseYear?: number | null;
  formats?: string[];
  editionNotes?: string | null;
  accentColor?: string | null;
  bgColor?: string | null;
  barcode?: string | null;
}

function getFormatShortBadge(formats?: string[]): string {
  const f = (formats || []).map((x) => x.toUpperCase());
  if (f.includes('4K UHD')) return '4K UHD';
  if (f.includes('3D BLU-RAY')) return '3D BD';
  if (f.includes('BLU-RAY')) return 'BLU-RAY';
  if (f.includes('DVD')) return 'DVD';
  if (f.includes('LASERDISC')) return 'LD';
  if (f.includes('VHS')) return 'VHS';
  return 'FILM';
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/**
 * Generates an offscreen CanvasTexture for an unscanned physical case spine.
 * Text reads top-to-bottom vertically matching retail home-video spines.
 */
export function createProceduralSpineTexture(input: ProceduralSpineInput): THREE.CanvasTexture {
  const isInspector = input.resolution === 'inspector';
  const w = isInspector ? 192 : 96;
  const h = isInspector ? 1024 : 512;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const preset = CASE_PRESETS[input.caseType];
  const bg = input.spineColor || (preset.material === 'clear_acrylic' ? '#e5e7eb' : DEFAULT_SPINE_COLOR);
  const fg = input.spineColorAccent || getContrastColor(bg);

  // Base gradient for subtle lighting depth
  const grad = ctx.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, 'rgba(0,0,0,0.22)');
  grad.addColorStop(0.18, 'rgba(255,255,255,0.06)');
  grad.addColorStop(0.82, 'rgba(0,0,0,0.0)');
  grad.addColorStop(1, 'rgba(0,0,0,0.26)');

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Top format header strip
  const topBandH = Math.round(h * 0.11);
  if (input.caseType === 'bluray_keep' || input.caseType === 'bluray_keep_thick') {
    ctx.fillStyle = '#0f4c9b';
    ctx.fillRect(0, 0, w, topBandH);
  } else if (input.caseType === 'uhd_keep') {
    ctx.fillStyle = '#09090b';
    ctx.fillRect(0, 0, w, topBandH);
  } else {
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ctx.fillRect(0, 0, w, Math.round(h * 0.085));
  }

  // Format badge text near top
  const badge = getFormatShortBadge(input.formats);
  ctx.save();
  ctx.fillStyle = input.caseType === 'criterion_clear' ? '#111827' : '#ffffff';
  ctx.font = `700 ${Math.round(w * 0.2)}px Inter, system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badge, w / 2, topBandH / 2);
  ctx.restore();

  // Bottom accent rule & year
  if (input.releaseYear) {
    ctx.save();
    ctx.fillStyle = fg;
    ctx.globalAlpha = 0.72;
    ctx.font = `600 ${Math.round(w * 0.22)}px Inter, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(input.releaseYear), w / 2, h - Math.round(h * 0.045));
    ctx.restore();
  }

  // Main rotated spine title
  const maxTextLen = h * 0.72;
  const cleanTitle = (input.title || 'Untitled').trim();
  let fontSize = Math.round(w * 0.42);
  ctx.font = `700 ${fontSize}px Inter, system-ui, sans-serif`;
  while (ctx.measureText(cleanTitle).width > maxTextLen && fontSize > Math.round(w * 0.2)) {
    fontSize -= 2;
    ctx.font = `700 ${fontSize}px Inter, system-ui, sans-serif`;
  }

  let displayTitle = cleanTitle;
  if (ctx.measureText(displayTitle).width > maxTextLen) {
    while (displayTitle.length > 4 && ctx.measureText(`${displayTitle}…`).width > maxTextLen) {
      displayTitle = displayTitle.slice(0, -1);
    }
    displayTitle = `${displayTitle}…`;
  }

  ctx.save();
  ctx.translate(w / 2, h * 0.51);
  ctx.rotate(Math.PI / 2);
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(displayTitle, 0, 0);
  ctx.restore();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = isInspector ? 4 : 2;
  return texture;
}

/**
 * Generates a retail-inspired procedural back cover texture for the 3D Inspector
 * when no real back-cover scan has been uploaded yet.
 */
export function createProceduralBackCoverTexture(
  input: ProceduralBackCoverInput
): THREE.CanvasTexture {
  const w = 600;
  const h = 880;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const bg = input.bgColor || '#18181b';
  const fg = getContrastColor(bg);
  const accent = input.accentColor || '#60a5fa';

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, bg);
  grad.addColorStop(1, '#09090b');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle top accent bar
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, w, 10);

  // Title header
  ctx.fillStyle = fg;
  ctx.font = '800 34px Inter, system-ui, sans-serif';
  ctx.textAlign = 'left';
  const titleLines = wrapText(ctx, (input.title || 'Untitled').toUpperCase(), w - 80, 2);
  let y = 78;
  for (const line of titleLines) {
    ctx.fillText(line, 40, y);
    y += 42;
  }

  // Director / Year meta line
  const metaParts: string[] = [];
  if (input.releaseYear) metaParts.push(String(input.releaseYear));
  if (input.director) metaParts.push(`Dir. ${input.director}`);
  if (metaParts.length > 0) {
    ctx.fillStyle = accent;
    ctx.font = '600 18px Inter, system-ui, sans-serif';
    ctx.fillText(metaParts.join('  •  '), 40, y + 6);
    y += 38;
  }

  // Divider rule
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(40, y + 6);
  ctx.lineTo(w - 40, y + 6);
  ctx.stroke();
  y += 40;

  // Synopsis block
  const synopsis =
    input.synopsis?.trim() ||
    'No back cover artwork uploaded yet. Upload or scrape a Back photo to replace this retail-style preview.';
  ctx.fillStyle = 'rgba(255,255,255,0.84)';
  ctx.font = '400 20px Inter, system-ui, sans-serif';
  const synLines = wrapText(ctx, synopsis, w - 80, 12);
  for (const line of synLines) {
    ctx.fillText(line, 40, y);
    y += 30;
  }

  // Format badges strip near bottom
  const badges = (input.formats || []).slice(0, 4);
  if (badges.length > 0) {
    let bx = 40;
    const by = h - 185;
    ctx.font = '700 14px Inter, system-ui, sans-serif';
    for (const b of badges) {
      const tw = ctx.measureText(b.toUpperCase()).width + 24;
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      drawRoundedRect(ctx, bx, by, tw, 30, 6);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillText(b.toUpperCase(), bx + 12, by + 20);
      bx += tw + 10;
    }
  }

  // Decorative UPC barcode block bottom-right
  const bcW = 160;
  const bcH = 82;
  const bcX = w - bcW - 40;
  const bcY = h - bcH - 42;
  ctx.fillStyle = '#ffffff';
  drawRoundedRect(ctx, bcX, bcY, bcW, bcH, 4);
  ctx.fill();

  const seedStr = input.barcode || input.title || '000000000000';
  let seed = 0;
  for (let i = 0; i < seedStr.length; i++) {
    seed = (seed * 31 + seedStr.charCodeAt(i)) >>> 0;
  }
  ctx.fillStyle = '#111827';
  let barX = bcX + 12;
  while (barX < bcX + bcW - 14) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const barW = (seed % 3) + 1;
    const draw = (seed % 5) !== 0;
    if (draw) ctx.fillRect(barX, bcY + 10, barW, bcH - 28);
    barX += barW + 2;
  }
  ctx.font = '600 11px monospace';
  ctx.textAlign = 'center';
  ctx.fillText((input.barcode || 'CINEFILE').slice(0, 14), bcX + bcW / 2, bcY + bcH - 7);

  // Subtle footer note
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.font = '500 13px Inter, system-ui, sans-serif';
  ctx.fillText(input.editionNotes?.trim().slice(0, 38) || 'CINEFILE ARCHIVE PREVIEW', 40, h - 52);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      if (lines.length === maxLines - 1) {
        let last = word;
        while (last.length > 3 && ctx.measureText(`${last}…`).width > maxWidth) {
          last = last.slice(0, -1);
        }
        lines.push(`${last}…`);
        return lines;
      }
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, maxLines);
}

const headerTextureCache = new Map<string, THREE.CanvasTexture>();

/**
 * Generates (and caches) a crisp retail top header band texture for stock 4K UHD
 * and Blu-ray keep cases so stock boxes display authentic `4K ULTRA HD` / `Blu-ray` branding.
 */
export function getHeaderBandTexture(kind: 'uhd' | 'bluray'): THREE.CanvasTexture {
  const cached = headerTextureCache.get(kind);
  if (cached) return cached;

  const w = 1024;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  if (kind === 'uhd') {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#1f1f24');
    grad.addColorStop(0.18, '#09090b');
    grad.addColorStop(0.85, '#09090b');
    grad.addColorStop(1, '#18181b');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle glossy reflection streak along top lip
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fillRect(0, 6, w, 10);

    // White rounded pill badge matching retail 4K Ultra HD keep cases
    const badgeW = 420;
    const badgeH = 70;
    const bx = (w - badgeW) / 2;
    const by = (h - badgeH) / 2;
    ctx.fillStyle = '#ffffff';
    drawRoundedRect(ctx, bx, by, badgeW, badgeH, 10);
    ctx.fill();

    // Inner text: bold "4K" + "ULTRA HD"
    ctx.fillStyle = '#09090b';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = '900 50px Inter, system-ui, -apple-system, sans-serif';
    ctx.fillText('4K', bx + 28, by + badgeH / 2 + 2);

    ctx.fillStyle = '#18181b';
    ctx.font = '700 40px Inter, system-ui, -apple-system, sans-serif';
    ctx.fillText('ULTRA', bx + 116, by + badgeH / 2 + 2);

    ctx.font = '900 40px Inter, system-ui, -apple-system, sans-serif';
    ctx.fillText('HD', bx + 266, by + badgeH / 2 + 2);

    // Tiny TM mark
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = '700 18px Inter, system-ui, sans-serif';
    ctx.fillText('TM', bx + badgeW + 10, by + 22);
  } else {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#2563eb');
    grad.addColorStop(0.22, '#0d56b8');
    grad.addColorStop(0.85, '#0a4494');
    grad.addColorStop(1, '#1d4ed8');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fillRect(0, 6, w, 10);

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'italic 800 56px Inter, system-ui, -apple-system, sans-serif';
    ctx.fillText('Blu-ray Disc', w / 2, h / 2 + 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  headerTextureCache.set(kind, tex);
  return tex;
}

export interface ProceduralFrontCoverInput {
  title: string;
  formats?: string[];
  releaseYear?: number | null;
  director?: string | null;
  bgColor?: string | null;
  accentColor?: string | null;
  resolution?: 'shelf' | 'inspector';
}

/**
 * Generates a crisp retail-inspired front cover fallback when no explicit cover photo
 * is set or when remote image loading fails CORS.
 */
export function createProceduralFrontCoverTexture(
  input: ProceduralFrontCoverInput
): THREE.CanvasTexture {
  const isInspector = input.resolution === 'inspector';
  const w = isInspector ? 600 : 256;
  const h = isInspector ? 880 : 376;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const bg = input.bgColor || '#1e293b';
  const fg = getContrastColor(bg);
  const accent = input.accentColor || '#60a5fa';

  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, bg);
  grad.addColorStop(1, '#09090b');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle decorative border frame
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = isInspector ? 4 : 2;
  ctx.strokeRect(w * 0.06, h * 0.05, w * 0.88, h * 0.9);

  // Format badge near top
  const badge = getFormatShortBadge(input.formats);
  ctx.fillStyle = accent;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${Math.round(w * 0.05)}px Inter, system-ui, sans-serif`;
  ctx.fillText(badge, w / 2, h * 0.14);

  // Title centered cleanly
  ctx.fillStyle = fg;
  const titleFontSize = Math.round(w * 0.095);
  ctx.font = `800 ${titleFontSize}px Inter, system-ui, sans-serif`;
  const lines = wrapText(ctx, (input.title || 'Untitled').toUpperCase(), w * 0.8, 4);
  const lineHeight = titleFontSize * 1.18;
  let y = h * 0.48 - ((lines.length - 1) * lineHeight) / 2;
  for (const line of lines) {
    ctx.fillText(line, w / 2, y);
    y += lineHeight;
  }

  // Year & director footer
  const metaParts: string[] = [];
  if (input.releaseYear) metaParts.push(String(input.releaseYear));
  if (input.director && isInspector) metaParts.push(input.director);
  if (metaParts.length > 0) {
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.font = `600 ${Math.round(w * 0.04)}px Inter, system-ui, sans-serif`;
    ctx.fillText(metaParts.join(' · '), w / 2, h * 0.86);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = isInspector ? 4 : 2;
  return tex;
}

export interface FrontTexturePalette {
  leftEdgeHex: string;
  dominantHex: string;
  accentHex: string;
}

function rgbToHex(r: number, g: number, b: number): string {
  const c = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

/**
 * Fast (<1ms) 24x24 canvas palette sampler on an already-loaded Three.js front cover texture.
 * Extracts the leftmost artwork edge color (for natural physical spine wrap continuation),
 * a darkened dominant background tone (for cohesive procedural back covers), and a vibrant accent.
 */
export function sampleFrontTexturePalette(tex: THREE.Texture | null | undefined): FrontTexturePalette | null {
  const img = tex?.image as HTMLImageElement | HTMLCanvasElement | ImageBitmap | undefined;
  if (!img) return null;
  try {
    const s = 24;
    const canvas = document.createElement('canvas');
    canvas.width = s;
    canvas.height = s;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img as CanvasImageSource, 0, 0, s, s);
    const { data } = ctx.getImageData(0, 0, s, s);

    // 1. Average leftmost 3 columns (12.5%) for seamless spine-edge continuation
    let lr = 0;
    let lg = 0;
    let lb = 0;
    let lCount = 0;
    for (let y = 2; y < s - 2; y++) {
      for (let x = 0; x < 3; x++) {
        const i = (y * s + x) * 4;
        lr += data[i];
        lg += data[i + 1];
        lb += data[i + 2];
        lCount++;
      }
    }

    // 2. Average overall dominant (slightly darkened for crisp text legibility on back cover)
    // and track most vibrant mid-bright pixel for accent
    let dr = 0;
    let dg = 0;
    let db = 0;
    let dCount = 0;
    let bestSat = -1;
    let ar = 96;
    let ag = 165;
    let ab = 250;

    for (let y = 0; y < s; y++) {
      for (let x = 0; x < s; x++) {
        const i = (y * s + x) * 4;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        dr += r;
        dg += g;
        db += b;
        dCount++;

        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const sat = max - min;
        const lum = (r + g + b) / 3;
        if (sat > bestSat && lum > 70 && lum < 235) {
          bestSat = sat;
          ar = r;
          ag = g;
          ab = b;
        }
      }
    }

    const scaleDark = 0.62;
    return {
      leftEdgeHex: rgbToHex(lr / lCount, lg / lCount, lb / lCount),
      dominantHex: rgbToHex((dr / dCount) * scaleDark, (dg / dCount) * scaleDark, (db / dCount) * scaleDark),
      accentHex: bestSat > 24 ? rgbToHex(ar, ag, ab) : '#60a5fa',
    };
  } catch {
    return null;
  }
}

/**
 * Simple requestIdleCallback micro-batcher for shelf procedural textures (max 4/frame).
 */
const idleQueue: Array<() => void> = [];
let idleScheduled = false;

export function enqueueProceduralBuild(fn: () => void): void {
  idleQueue.push(fn);
  if (idleScheduled) return;
  idleScheduled = true;

  const pump = () => {
    idleScheduled = false;
    let processed = 0;
    while (idleQueue.length > 0 && processed < 4) {
      const task = idleQueue.shift();
      task?.();
      processed += 1;
    }
    if (idleQueue.length > 0) {
      idleScheduled = true;
      schedule(pump);
    }
  };

  const schedule = (cb: () => void) => {
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      (window as any).requestIdleCallback(cb, { timeout: 60 });
    } else {
      setTimeout(cb, 16);
    }
  };

  schedule(pump);
}
