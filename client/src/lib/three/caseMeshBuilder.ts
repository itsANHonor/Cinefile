import * as THREE from 'three';
import { CASE_PRESETS, CaseType, SLIPCOVER_OFFSET_MM } from '../casePresets';
import {
  SCENE_SCALE,
  getCaseVisualProfile,
  getSharedBottomRoundedFaceGeometry,
  getSharedBoxGeometry,
  getSharedRoundedFaceGeometry,
  getSharedRoundedPlateGeometry,
  getSharedTopRoundedFaceGeometry,
} from './caseGeometry';
import { getHeaderBandTexture } from './proceduralTextures';

export interface CaseMeshSpec {
  caseType: CaseType;
  widthMm: number;   // Outer spine thickness (incl. slipcover if active)
  heightMm: number;  // Outer standing height
  depthMm: number;   // Outer cover width / depth
  baseWidthMm: number;
  baseHeightMm: number;
  baseDepthMm: number;
  hasSlipcover: boolean;
  caseColor?: string | null;
  spineColor?: string | null;
  frontTexture?: THREE.Texture | null;
  backTexture?: THREE.Texture | null;
  spineTexture?: THREE.Texture | null;
  slipcoverFrontTexture?: THREE.Texture | null;
  slipcoverBackTexture?: THREE.Texture | null;
  slipcoverSpineTexture?: THREE.Texture | null;
}

export interface BuiltCase3D {
  group: THREE.Group;
  bodyMaterials: THREE.MeshStandardMaterial[];
  slipcoverGroup: THREE.Group | null;
  slipcoverMaterials: THREE.MeshStandardMaterial[];
  setSlipcoverSlide: (amount: number) => void;
  setFrontTexture: (tex: THREE.Texture | null) => void;
  setBackTexture: (tex: THREE.Texture | null) => void;
  setSpineTexture: (tex: THREE.Texture | null) => void;
  setSlipcoverTextures: (front: THREE.Texture | null, back: THREE.Texture | null, spine: THREE.Texture | null) => void;
  dispose: () => void;
}

/**
 * Builds a realistic parametric 3D physical-media case group across all 17 CaseTypes,
 * with distinct PBR materials, optional Blu-ray/4K top header band, rounded SteelBook
 * corners + recessed spine, and a detachable matte O-ring Slipcover sleeve.
 */
export function buildCaseMesh(spec: CaseMeshSpec): BuiltCase3D {
  const preset = CASE_PRESETS[spec.caseType];
  const profile = getCaseVisualProfile(spec.caseType);
  const shellColorHex = spec.caseColor || preset.defaultShellColor;
  const edgeTint = new THREE.Color(shellColorHex);
  const innerSpineColor = spec.spineColor ? new THREE.Color(spec.spineColor) : edgeTint;

  const group = new THREE.Group();
  const bodyMaterials: THREE.MeshStandardMaterial[] = [];

  const bw = Math.max(2, spec.baseWidthMm);
  const bh = Math.max(20, spec.baseHeightMm);
  const bd = Math.max(20, spec.baseDepthMm);

  const makeFaceMat = (
    tex: THREE.Texture | null | undefined,
    fallbackColor: THREE.Color,
    roughness = profile.roughness,
    metalness = profile.metalness
  ) => {
    const isSteelFace = (spec.caseType === 'steelbook_g2' || spec.caseType === 'steelbook_g1') && Boolean(tex);
    const mat = new THREE.MeshStandardMaterial({
      color: tex ? 0xffffff : fallbackColor,
      map: tex || null,
      roughness: isSteelFace ? 0.30 : roughness,
      // Keep artwork vivid on SteelBooks while exposed rim carries high metallic sheen
      metalness: isSteelFace ? 0.28 : metalness,
      transparent: profile.transparentShell && !tex,
      opacity: profile.transparentShell && !tex ? profile.shellOpacity : 1,
    });
    bodyMaterials.push(mat);
    return mat;
  };

  // Materials ordered to match BoxGeometry faces: [+X open, -X spine, +Y top, -Y bottom, +Z front, -Z back]
  const openingMat = makeFaceMat(null, edgeTint.clone().multiplyScalar(0.85));
  const spineMat = makeFaceMat(spec.spineTexture, innerSpineColor);
  const topMat = makeFaceMat(null, edgeTint.clone().multiplyScalar(1.05));
  const bottomMat = makeFaceMat(null, edgeTint.clone().multiplyScalar(0.75));
  const frontMat = makeFaceMat(spec.frontTexture, edgeTint);
  const backMat = makeFaceMat(spec.backTexture, innerSpineColor.clone().multiplyScalar(0.9));

  const isSteelType = spec.caseType === 'steelbook_g2' || spec.caseType === 'steelbook_g1';
  const useRoundedShell = profile.cornerRadiusMm > 0;

  if (useRoundedShell) {
    // 1. Rounded outer plastic / metallic shell (`plate + 2*bevel < bw` so front/back faces sit cleanly outside)
    const shellColor = isSteelType
      ? new THREE.Color(spec.caseColor || '#52525b')
      : edgeTint;
    const shellMat = new THREE.MeshStandardMaterial({
      color: shellColor,
      metalness: isSteelType ? 0.85 : profile.metalness,
      roughness: isSteelType ? 0.22 : profile.roughness,
      transparent: profile.transparentShell && !isSteelType,
      opacity: profile.transparentShell && !isSteelType ? profile.shellOpacity : 1,
    });
    bodyMaterials.push(shellMat);

    const rimThicknessMm = Math.max(1.5, bw - 1.2);
    const rimGeo = getSharedRoundedPlateGeometry(
      `rim:${spec.caseType}`,
      bd,
      bh,
      rimThicknessMm,
      profile.cornerRadiusMm,
      0.6
    );
    const rimMesh = new THREE.Mesh(rimGeo, shellMat);
    rimMesh.castShadow = true;
    rimMesh.receiveShadow = true;
    group.add(rimMesh);

    // 2. Curved rounded-corner Front (+Z) and Back (-Z) artwork faces.
    // On keep cases with a molded header band (Blu-ray / 4K UHD), position the paper wrap
    // strictly BELOW the opaque header lip so cover titles never bleed behind the logo.
    const faceInsetMm = isSteelType ? 0.4 : Math.max(0.8, profile.insetWrapMm);
    const faceW = Math.max(10, bd - faceInsetMm);
    const headerReserveMm = profile.hasHeaderBand ? profile.headerHeightMm : 0;
    const faceH = Math.max(10, bh - headerReserveMm - faceInsetMm);
    const faceCenterYMm = -headerReserveMm / 2 + (profile.hasHeaderBand ? faceInsetMm * 0.25 : 0);
    const faceRadiusMm = Math.max(1.0, profile.cornerRadiusMm - faceInsetMm * 0.35);
    const faceGeo = profile.hasHeaderBand
      ? getSharedBottomRoundedFaceGeometry(
          `face:${spec.caseType}`,
          faceW,
          faceH,
          faceRadiusMm
        )
      : getSharedRoundedFaceGeometry(
          `face:${spec.caseType}`,
          faceW,
          faceH,
          faceRadiusMm
        );

    const frontFace = new THREE.Mesh(faceGeo, frontMat);
    frontFace.position.set(0, faceCenterYMm * SCENE_SCALE, (bw / 2 + 0.04) * SCENE_SCALE);
    frontFace.castShadow = true;
    frontFace.receiveShadow = true;
    group.add(frontFace);

    const backFace = new THREE.Mesh(faceGeo, backMat);
    backFace.rotation.y = Math.PI;
    backFace.position.set(0, faceCenterYMm * SCENE_SCALE, -(bw / 2 + 0.04) * SCENE_SCALE);
    backFace.castShadow = true;
    backFace.receiveShadow = true;
    group.add(backFace);

    // 3. Flush outer -X Spine plate so procedural/scanned spine labels always render cleanly
    const spinePlateGeo = new THREE.PlaneGeometry(
      Math.max(2, bw - 1.4) * SCENE_SCALE,
      Math.max(20, bh - profile.cornerRadiusMm * 0.8) * SCENE_SCALE
    );
    const spinePlateMesh = new THREE.Mesh(spinePlateGeo, spineMat);
    spinePlateMesh.rotation.y = -Math.PI / 2;
    spinePlateMesh.position.x = -(bd / 2 + 0.63) * SCENE_SCALE;
    group.add(spinePlateMesh);

    // 4. Opaque molded top header band for Blu-ray Disc / 4K ULTRA HD stock keep cases
    if (profile.hasHeaderBand) {
      const isUhd = spec.caseType === 'uhd_keep';
      const headerTex = getHeaderBandTexture(isUhd ? 'uhd' : 'bluray');
      const bandFaceMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: headerTex,
        roughness: 0.18,
        metalness: 0.12,
        transparent: false,
        opacity: 1,
      });
      bodyMaterials.push(bandFaceMat);

      const bandGeo = getSharedTopRoundedFaceGeometry(
        `bandface:${spec.caseType}`,
        bd + 0.25,
        profile.headerHeightMm + 0.4,
        profile.cornerRadiusMm
      );
      const bandY = ((bh - profile.headerHeightMm) / 2 + 0.15) * SCENE_SCALE;

      const frontBand = new THREE.Mesh(bandGeo, bandFaceMat);
      frontBand.position.set(0, bandY, (bw / 2 + 0.12) * SCENE_SCALE);
      group.add(frontBand);

      const backBand = new THREE.Mesh(bandGeo, bandFaceMat);
      backBand.rotation.y = Math.PI;
      backBand.position.set(0, bandY, -(bw / 2 + 0.12) * SCENE_SCALE);
      group.add(backBand);
    }
  } else {
    // Sharp-cornered cardboard sleeves, digipacks, box sets, custom_box, VHS slipcase & LaserDiscs
    const coreGeo = getSharedBoxGeometry(`core:${spec.caseType}`, bd, bh, bw);
    const coreMesh = new THREE.Mesh(coreGeo, [
      openingMat,
      spineMat,
      topMat,
      bottomMat,
      frontMat,
      backMat,
    ]);
    coreMesh.castShadow = true;
    coreMesh.receiveShadow = true;
    group.add(coreMesh);
  }

  // Optional detachable matte cardboard Slipcover O-ring sleeve
  let slipcoverGroup: THREE.Group | null = null;
  const slipcoverMaterials: THREE.MeshStandardMaterial[] = [];
  let slipFrontMat: THREE.MeshStandardMaterial | null = null;
  let slipBackMat: THREE.MeshStandardMaterial | null = null;
  let slipSpineMat: THREE.MeshStandardMaterial | null = null;

  if (spec.hasSlipcover) {
    slipcoverGroup = new THREE.Group();
    const sw = bw + SLIPCOVER_OFFSET_MM.widthMm;
    const sh = bh + SLIPCOVER_OFFSET_MM.heightMm;
    const sd = bd + SLIPCOVER_OFFSET_MM.depthMm;

    const slipEdgeMat = new THREE.MeshStandardMaterial({
      color: innerSpineColor.clone().multiplyScalar(0.95),
      roughness: 0.86,
      metalness: 0.02,
      transparent: true,
      opacity: 0.14, // Keep open top/bottom visually hollow
    });
    const makeSlipMat = (tex: THREE.Texture | null | undefined, fallback: THREE.Texture | null | undefined) => {
      const m = new THREE.MeshStandardMaterial({
        color: tex || fallback ? 0xffffff : innerSpineColor,
        map: tex || fallback || null,
        roughness: 0.82,
        metalness: 0.04,
      });
      slipcoverMaterials.push(m);
      return m;
    };
    slipcoverMaterials.push(slipEdgeMat);

    slipSpineMat = makeSlipMat(spec.slipcoverSpineTexture, spec.spineTexture);
    slipFrontMat = makeSlipMat(spec.slipcoverFrontTexture, spec.frontTexture);
    slipBackMat = makeSlipMat(spec.slipcoverBackTexture, spec.backTexture);

    const openEdgeMat = new THREE.MeshStandardMaterial({
      color: innerSpineColor.clone().multiplyScalar(0.88),
      roughness: 0.88,
      metalness: 0.02,
    });
    slipcoverMaterials.push(openEdgeMat);

    const slipGeo = getSharedBoxGeometry('slipcover', sd, sh, sw);
    const slipMesh = new THREE.Mesh(slipGeo, [
      openEdgeMat,
      slipSpineMat,
      slipEdgeMat,
      slipEdgeMat,
      slipFrontMat,
      slipBackMat,
    ]);
    slipMesh.castShadow = true;
    slipMesh.receiveShadow = true;
    slipcoverGroup.add(slipMesh);
    group.add(slipcoverGroup);
  }

  const updateMatTexture = (mat: THREE.MeshStandardMaterial | null, tex: THREE.Texture | null, fallbackHex: THREE.Color) => {
    if (!mat) return;
    mat.map = tex || null;
    mat.color.set(tex ? 0xffffff : fallbackHex);
    if (isSteelType && mat !== slipFrontMat && mat !== slipBackMat && mat !== slipSpineMat) {
      mat.metalness = tex ? 0.28 : profile.metalness;
      mat.roughness = tex ? 0.30 : profile.roughness;
    }
    mat.transparent = !tex && profile.transparentShell && mat !== slipFrontMat && mat !== slipBackMat && mat !== slipSpineMat;
    mat.opacity = mat.transparent ? profile.shellOpacity : 1;
    mat.needsUpdate = true;
  };

  return {
    group,
    bodyMaterials,
    slipcoverGroup,
    slipcoverMaterials,
    setSlipcoverSlide(amount: number) {
      if (!slipcoverGroup) return;
      const clamped = Math.max(0, Math.min(1, amount));
      slipcoverGroup.position.y = clamped * bh * 0.72 * SCENE_SCALE;
    },
    setFrontTexture(tex) {
      updateMatTexture(frontMat, tex, edgeTint);
      if (slipFrontMat && !spec.slipcoverFrontTexture) {
        slipFrontMat.map = tex || null;
        slipFrontMat.color.set(tex ? 0xffffff : innerSpineColor);
        slipFrontMat.needsUpdate = true;
      }
    },
    setBackTexture(tex) {
      updateMatTexture(backMat, tex, innerSpineColor.clone().multiplyScalar(0.9));
      if (slipBackMat && !spec.slipcoverBackTexture) {
        slipBackMat.map = tex || null;
        slipBackMat.color.set(tex ? 0xffffff : innerSpineColor);
        slipBackMat.needsUpdate = true;
      }
    },
    setSpineTexture(tex) {
      updateMatTexture(spineMat, tex, innerSpineColor);
      if (slipSpineMat && !spec.slipcoverSpineTexture) {
        slipSpineMat.map = tex || null;
        slipSpineMat.color.set(tex ? 0xffffff : innerSpineColor);
        slipSpineMat.needsUpdate = true;
      }
    },
    setSlipcoverTextures(front, back, spine) {
      if (slipFrontMat && front) {
        slipFrontMat.map = front;
        slipFrontMat.color.set(0xffffff);
        slipFrontMat.needsUpdate = true;
      }
      if (slipBackMat && back) {
        slipBackMat.map = back;
        slipBackMat.color.set(0xffffff);
        slipBackMat.needsUpdate = true;
      }
      if (slipSpineMat && spine) {
        slipSpineMat.map = spine;
        slipSpineMat.color.set(0xffffff);
        slipSpineMat.needsUpdate = true;
      }
    },
    dispose() {
      for (const m of bodyMaterials) m.dispose();
      for (const m of slipcoverMaterials) m.dispose();
      group.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.geometry instanceof THREE.PlaneGeometry) {
          obj.geometry.dispose();
        }
      });
    },
  };
}
