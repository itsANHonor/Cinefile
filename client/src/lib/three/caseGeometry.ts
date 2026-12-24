import * as THREE from 'three';
import { CaseType } from '../casePresets';

/**
 * Scale factor from millimeters to Three.js scene units (1 unit = 10mm).
 *
 * Local Case Coordinate Convention (matches BoxGeometry face indices):
 *   - Local X = depthMm (cover width, ~135mm -> 13.5 units)
 *   - Local Y = heightMm (standing height, ~171.5mm -> 17.15 units)
 *   - Local Z = widthMm (spine thickness, ~12.5mm -> 1.25 units)
 *   - Face 0 (+X): opening / page edge
 *   - Face 1 (-X): SPINE (widthMm x heightMm)
 *   - Face 2 (+Y): top edge
 *   - Face 3 (-Y): bottom edge
 *   - Face 4 (+Z): FRONT COVER (depthMm x heightMm)
 *   - Face 5 (-Z): BACK COVER (depthMm x heightMm)
 *
 * Shelf Placement Rotation (viewer looks from +Z toward origin):
 *   - Cover-out: rotation.y = 0        (Front +Z faces viewer; shelf span = depthMm)
 *   - Spine-out: rotation.y = +PI / 2  (Spine -X faces viewer; shelf span = widthMm)
 */
export const SCENE_SCALE = 0.1;

const geometryCache = new Map<string, THREE.BufferGeometry>();

function dimKey(caseType: string, xMm: number, yMm: number, zMm: number, extra = ''): string {
  const rx = Math.round(xMm * 2) / 2;
  const ry = Math.round(yMm * 2) / 2;
  const rz = Math.round(zMm * 2) / 2;
  return `${caseType}:${rx}x${ry}x${rz}${extra ? `:${extra}` : ''}`;
}

export function getSharedBoxGeometry(
  tag: string,
  coverDepthMm: number,
  heightMm: number,
  spineWidthMm: number
): THREE.BoxGeometry {
  const key = dimKey(tag, coverDepthMm, heightMm, spineWidthMm);
  const existing = geometryCache.get(key) as THREE.BoxGeometry | undefined;
  if (existing) return existing;
  const geo = new THREE.BoxGeometry(
    coverDepthMm * SCENE_SCALE,
    heightMm * SCENE_SCALE,
    spineWidthMm * SCENE_SCALE
  );
  geometryCache.set(key, geo);
  return geo;
}

/**
 * Parametric rounded-corner metallic shell for SteelBooks / vinyl VHS clamshells.
 * Corner radius is computed in fixed real-world mm so oversized custom dimensions
 * never distort or stretch corner bevels.
 */
export function getSharedRoundedPlateGeometry(
  tag: string,
  coverDepthMm: number,
  heightMm: number,
  plateThicknessMm: number,
  cornerRadiusMm: number,
  bevelMm = 0.8
): THREE.ExtrudeGeometry {
  const key = dimKey(tag, coverDepthMm, heightMm, plateThicknessMm, `r${cornerRadiusMm}b${bevelMm}`);
  const existing = geometryCache.get(key) as THREE.ExtrudeGeometry | undefined;
  if (existing) return existing;

  const w = coverDepthMm * SCENE_SCALE;
  const h = heightMm * SCENE_SCALE;
  const d = Math.max(0.05, plateThicknessMm * SCENE_SCALE);
  const r = Math.min(cornerRadiusMm * SCENE_SCALE, w * 0.15, h * 0.15);
  const bev = Math.min(bevelMm * SCENE_SCALE, d * 0.4);

  const shape = new THREE.Shape();
  const hw = w / 2;
  const hh = h / 2;

  shape.moveTo(-hw + r, -hh);
  shape.lineTo(hw - r, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
  shape.lineTo(hw, hh - r);
  shape.quadraticCurveTo(hw, hh, hw - r, hh);
  shape.lineTo(-hw + r, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
  shape.lineTo(-hw, -hh + r);
  shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: d,
    bevelEnabled: bev > 0.01,
    bevelThickness: bev,
    bevelSize: bev,
    bevelSegments: 2,
    curveSegments: 6,
  });

  // Normalize UVs across [0, 1] x [0, 1] for crisp non-distorted cover art
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  if (pos && uv) {
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      uv.setXY(i, (px + hw) / w, (py + hh) / h);
    }
    uv.needsUpdate = true;
  }

  geo.translate(0, 0, -d / 2);
  geometryCache.set(key, geo);
  return geo;
}

/**
 * Flat rounded-rectangle face geometry with normalized [0,1] UVs so cover art
 * itself cleanly follows the curved corners of Blu-ray, 4K, DVD, Criterion & SteelBook cases.
 */
export function getSharedRoundedFaceGeometry(
  tag: string,
  coverDepthMm: number,
  heightMm: number,
  cornerRadiusMm: number
): THREE.ShapeGeometry {
  const key = dimKey(tag, coverDepthMm, heightMm, 0, `face_r${cornerRadiusMm}`);
  const existing = geometryCache.get(key) as THREE.ShapeGeometry | undefined;
  if (existing) return existing;

  const w = coverDepthMm * SCENE_SCALE;
  const h = heightMm * SCENE_SCALE;
  const hw = w / 2;
  const hh = h / 2;
  const r = Math.min(cornerRadiusMm * SCENE_SCALE, w * 0.15, h * 0.15);

  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, -hh);
  shape.lineTo(hw - r, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
  shape.lineTo(hw, hh - r);
  shape.quadraticCurveTo(hw, hh, hw - r, hh);
  shape.lineTo(-hw + r, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
  shape.lineTo(-hw, -hh + r);
  shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);

  const geo = new THREE.ShapeGeometry(shape, 8);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  if (pos && uv) {
    for (let i = 0; i < pos.count; i++) {
      uv.setXY(i, (pos.getX(i) + hw) / w, (pos.getY(i) + hh) / h);
    }
    uv.needsUpdate = true;
  }

  geometryCache.set(key, geo);
  return geo;
}

/**
 * Top-rounded face/band geometry (straight bottom edge, rounded top corners)
 * so 4K ULTRA HD and Blu-ray Disc header banners follow the curved case top.
 */
export function getSharedTopRoundedFaceGeometry(
  tag: string,
  widthMm: number,
  heightMm: number,
  cornerRadiusMm: number
): THREE.ShapeGeometry {
  const key = dimKey(tag, widthMm, heightMm, 0, `topface_r${cornerRadiusMm}`);
  const existing = geometryCache.get(key) as THREE.ShapeGeometry | undefined;
  if (existing) return existing;

  const w = widthMm * SCENE_SCALE;
  const h = heightMm * SCENE_SCALE;
  const hw = w / 2;
  const hh = h / 2;
  const r = Math.min(cornerRadiusMm * SCENE_SCALE, w * 0.15, h * 0.7);

  const shape = new THREE.Shape();
  shape.moveTo(-hw, -hh);
  shape.lineTo(hw, -hh);
  shape.lineTo(hw, hh - r);
  shape.quadraticCurveTo(hw, hh, hw - r, hh);
  shape.lineTo(-hw + r, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
  shape.lineTo(-hw, -hh);

  const geo = new THREE.ShapeGeometry(shape, 8);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  if (pos && uv) {
    for (let i = 0; i < pos.count; i++) {
      uv.setXY(i, (pos.getX(i) + hw) / w, (pos.getY(i) + hh) / h);
    }
    uv.needsUpdate = true;
  }

  geometryCache.set(key, geo);
  return geo;
}

/**
 * Bottom-rounded face geometry (straight top edge, rounded bottom corners)
 * so Blu-ray Disc and 4K ULTRA HD paper wraps sit cleanly BELOW the molded
 * top header band without text bleeding behind the logo.
 */
export function getSharedBottomRoundedFaceGeometry(
  tag: string,
  widthMm: number,
  heightMm: number,
  cornerRadiusMm: number
): THREE.ShapeGeometry {
  const key = dimKey(tag, widthMm, heightMm, 0, `botface_r${cornerRadiusMm}`);
  const existing = geometryCache.get(key) as THREE.ShapeGeometry | undefined;
  if (existing) return existing;

  const w = widthMm * SCENE_SCALE;
  const h = heightMm * SCENE_SCALE;
  const hw = w / 2;
  const hh = h / 2;
  const r = Math.min(cornerRadiusMm * SCENE_SCALE, w * 0.15, h * 0.15);

  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, -hh);
  shape.lineTo(hw - r, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
  shape.lineTo(hw, hh);
  shape.lineTo(-hw, hh);
  shape.lineTo(-hw, -hh + r);
  shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);

  const geo = new THREE.ShapeGeometry(shape, 8);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  if (pos && uv) {
    for (let i = 0; i < pos.count; i++) {
      uv.setXY(i, (pos.getX(i) + hw) / w, (pos.getY(i) + hh) / h);
    }
    uv.needsUpdate = true;
  }

  geometryCache.set(key, geo);
  return geo;
}

export function getCaseVisualProfile(caseType: CaseType) {
  switch (caseType) {
    case 'bluray_keep':
    case 'bluray_keep_thick':
      return {
        hasHeaderBand: true,
        headerHeightMm: 12.0,
        insetWrapMm: 1.5,
        cornerRadiusMm: 4.5,
        roughness: 0.28,
        metalness: 0.08,
        transparentShell: true,
        shellOpacity: 0.88,
      };
    case 'uhd_keep':
      return {
        hasHeaderBand: true,
        headerHeightMm: 12.0,
        insetWrapMm: 1.4,
        cornerRadiusMm: 4.5,
        roughness: 0.34,
        metalness: 0.1,
        transparentShell: false,
        shellOpacity: 1,
      };
    case 'steelbook_g2':
    case 'steelbook_g1':
      return {
        hasHeaderBand: false,
        headerHeightMm: 0,
        insetWrapMm: 0,
        cornerRadiusMm: 5.5,
        roughness: 0.26,
        metalness: 0.74,
        transparentShell: false,
        shellOpacity: 1,
      };
    case 'criterion_clear':
      return {
        hasHeaderBand: false,
        headerHeightMm: 0,
        insetWrapMm: 1.8,
        cornerRadiusMm: 3.5,
        roughness: 0.2,
        metalness: 0.05,
        transparentShell: true,
        shellOpacity: 0.62,
      };
    case 'dvd_keep':
    case 'dvd_slim':
      return {
        hasHeaderBand: false,
        headerHeightMm: 0,
        insetWrapMm: 1.2,
        cornerRadiusMm: 4.5,
        roughness: 0.38,
        metalness: 0.06,
        transparentShell: false,
        shellOpacity: 1,
      };
    case 'vhs_clamshell':
      return {
        hasHeaderBand: false,
        headerHeightMm: 0,
        insetWrapMm: 2.0,
        cornerRadiusMm: 6.0,
        roughness: 0.48,
        metalness: 0.04,
        transparentShell: false,
        shellOpacity: 1,
      };
    case 'digital_only':
      return {
        hasHeaderBand: false,
        headerHeightMm: 0,
        insetWrapMm: 0,
        cornerRadiusMm: 4.0,
        roughness: 0.15,
        metalness: 0.15,
        transparentShell: true,
        shellOpacity: 0.72,
      };
    case 'digipack':
    case 'box_set_bluray':
    case 'box_set_dvd':
    case 'custom_box':
    case 'vhs_slipcase':
    case 'laserdisc_single':
    case 'laserdisc_gatefold':
      return {
        hasHeaderBand: false,
        headerHeightMm: 0,
        insetWrapMm: 0,
        cornerRadiusMm: 0,
        roughness: 0.84,
        metalness: 0.03,
        transparentShell: false,
        shellOpacity: 1,
      };
    default:
      return {
        hasHeaderBand: false,
        headerHeightMm: 0,
        insetWrapMm: 1.2,
        cornerRadiusMm: 0,
        roughness: 0.4,
        metalness: 0.05,
        transparentShell: false,
        shellOpacity: 1,
      };
  }
}

export function disposeSharedGeometries(): void {
  for (const geo of geometryCache.values()) {
    geo.dispose();
  }
  geometryCache.clear();
}
