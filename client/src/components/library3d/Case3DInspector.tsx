import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  CASE_PRESETS,
  CaseType,
  resolveItemDimensionsMm,
  resolveItemSidePhotos,
} from '../../lib/casePresets';
import { buildCaseMesh, BuiltCase3D } from '../../lib/three/caseMeshBuilder';
import { SCENE_SCALE } from '../../lib/three/caseGeometry';
import { textureManager } from '../../lib/three/textureManager';
import {
  createProceduralBackCoverTexture,
  createProceduralFrontCoverTexture,
  createProceduralSpineTexture,
  sampleFrontTexturePalette,
} from '../../lib/three/proceduralTextures';
import type { CustomImage } from '../../types';

export interface Case3DInspectorProps {
  name: string;
  physicalFormat?: string[] | string | null;
  editionNotes?: string | null;
  caseType?: CaseType | null;
  hasSlipcover?: boolean | null;
  thicknessUnits?: number | null;
  widthMm?: number | null;
  heightMm?: number | null;
  depthMm?: number | null;
  caseColor?: string | null;
  spineColor?: string | null;
  spineColorAccent?: string | null;
  customImages?: CustomImage[] | null;
  customImageUrl?: string | null;
  coverArtUrl?: string | null;
  synopsis?: string | null;
  director?: string | null;
  releaseYear?: number | null;
  barcode?: string | null;
  compact?: boolean;
  initialAngle?: 'hero' | 'front' | 'spine' | 'back';
  viewportClassName?: string;
  className?: string;
}

const ANGLE_PRESETS = {
  hero: { rotY: 0.42, rotX: 0.08, zoom: 1.0 },
  front: { rotY: 0, rotX: 0, zoom: 1.0 },
  spine: { rotY: Math.PI / 2, rotX: 0, zoom: 1.0 },
  back: { rotY: Math.PI, rotX: 0, zoom: 1.0 },
} as const;

const Case3DInspector: React.FC<Case3DInspectorProps> = (props) => {
  const {
    name,
    physicalFormat,
    editionNotes,
    caseType,
    hasSlipcover,
    thicknessUnits,
    widthMm,
    heightMm,
    depthMm,
    caseColor,
    spineColor,
    spineColorAccent,
    customImages,
    customImageUrl,
    coverArtUrl,
    synopsis,
    director,
    releaseYear,
    barcode,
    compact = false,
    initialAngle = 'hero',
    viewportClassName,
    className = '',
  } = props;

  const containerRef = useRef<HTMLDivElement>(null);
  const [webglFailed, setWebglFailed] = useState(false);
  const [slipOff, setSlipOff] = useState(false);

  const resolved = resolveItemDimensionsMm({
    physical_format: physicalFormat,
    edition_notes: editionNotes,
    thickness_units: thicknessUnits,
    width_mm: widthMm,
    height_mm: heightMm,
    depth_mm: depthMm,
    case_type: caseType,
    has_slipcover: hasSlipcover,
    custom_images: customImages,
    custom_image_url: customImageUrl,
  });

  const sides = resolveItemSidePhotos({
    custom_images: customImages,
    custom_image_url: customImageUrl,
    cover_art_url: coverArtUrl,
  });

  const preset = CASE_PRESETS[resolved.effectiveCaseType];

  // Camera/orbit refs for render-on-demand loop
  const targetRotYRef = useRef<number>(ANGLE_PRESETS[initialAngle].rotY);
  const targetRotXRef = useRef<number>(ANGLE_PRESETS[initialAngle].rotX);
  const targetZoomRef = useRef<number>(ANGLE_PRESETS[initialAngle].zoom);
  const targetSlipRef = useRef<number>(0);
  const scheduleRenderRef = useRef<() => void>(() => {});

  useEffect(() => {
    targetSlipRef.current = slipOff ? 1 : 0;
    scheduleRenderRef.current();
  }, [slipOff]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
    } catch {
      setWebglFailed(true);
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const width = Math.max(120, container.clientWidth || 320);
    const height = Math.max(120, container.clientHeight || (compact ? 288 : 560));
    renderer.setSize(width, height, false);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.cursor = 'grab';
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();

    // Studio environment map so metallic SteelBooks & glossy plastic catch real highlights
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmrem.dispose();

    const caseH = resolved.heightMm * SCENE_SCALE;
    const caseW = resolved.depthMm * SCENE_SCALE;
    const caseD = resolved.widthMm * SCENE_SCALE;
    const maxDim = Math.max(caseH, caseW, caseD);
    const fovDeg = 32;
    const fovRad = THREE.MathUtils.degToRad(fovDeg);
    const fillRatio = compact ? 0.78 : 0.82;

    // Fit case tightly to BOTH viewport height and width (responsive for phones, wide LaserDiscs & box sets)
    const computeBaseDist = (w: number, h: number) => {
      const aspect = Math.max(0.4, w / Math.max(1, h));
      const halfTanV = Math.tan(fovRad / 2);
      const halfTanH = halfTanV * aspect;
      const distV = (caseH / 2) / (halfTanV * fillRatio);
      // Account for angled hero view horizontal footprint (~cover + partial spine)
      const diagW = Math.hypot(caseW, caseD);
      const distH = (diagW / 2) / (halfTanH * fillRatio);
      return Math.max(distV, distH) * 1.02;
    };

    let baseDist = computeBaseDist(width, height);
    const camera = new THREE.PerspectiveCamera(fovDeg, width / height, 0.5, 500);
    camera.position.set(0, 0, baseDist);

    // Studio three-point lighting
    const hemi = new THREE.HemisphereLight(0xffffff, 0x334155, 1.15);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfffaf0, 1.6);
    keyLight.position.set(maxDim * 1.4, maxDim * 1.6, maxDim * 2.2);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 512;
    keyLight.shadow.mapSize.height = 512;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.7);
    rimLight.position.set(-maxDim * 1.8, maxDim * 0.6, -maxDim * 1.6);
    scene.add(rimLight);

    const pivot = new THREE.Group();
    scene.add(pivot);

    // Procedural fallback textures for instant frame-0 rendering (and when cover photo is absent/CORS-blocked)
    const procFrontTex = createProceduralFrontCoverTexture({
      title: name,
      formats: Array.isArray(physicalFormat) ? physicalFormat : undefined,
      releaseYear,
      director,
      bgColor: spineColor || '#1e293b',
      accentColor: spineColorAccent || '#60a5fa',
      resolution: compact ? 'shelf' : 'inspector',
    });
    let activeProcSpineTex: THREE.CanvasTexture | null = createProceduralSpineTexture({
      title: name,
      caseType: resolved.effectiveCaseType,
      formats: Array.isArray(physicalFormat) ? physicalFormat : undefined,
      spineColor,
      spineColorAccent,
      caseColor,
      releaseYear,
      resolution: compact ? 'shelf' : 'inspector',
    });
    let activeProcBackTex: THREE.CanvasTexture | null = createProceduralBackCoverTexture({
      title: name,
      synopsis,
      director,
      releaseYear,
      formats: Array.isArray(physicalFormat) ? physicalFormat : undefined,
      editionNotes,
      bgColor: spineColor || '#1e293b',
      accentColor: spineColorAccent || '#60a5fa',
      barcode,
    });

    const built: BuiltCase3D = buildCaseMesh({
      caseType: resolved.effectiveCaseType,
      widthMm: resolved.widthMm,
      heightMm: resolved.heightMm,
      depthMm: resolved.depthMm,
      baseWidthMm: resolved.baseWidthMm,
      baseHeightMm: resolved.baseHeightMm,
      baseDepthMm: resolved.baseDepthMm,
      hasSlipcover: resolved.effectiveHasSlipcover,
      caseColor,
      spineColor,
      frontTexture: procFrontTex,
      spineTexture: activeProcSpineTex,
      backTexture: activeProcBackTex,
    });
    pivot.add(built.group);

    // Subtle ground contact shadow plane
    const shadowGeo = new THREE.PlaneGeometry(maxDim * 2.2, maxDim * 2.2);
    const shadowMat = new THREE.ShadowMaterial({ opacity: 0.22 });
    const shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -(resolved.heightMm * SCENE_SCALE) / 2 - 0.15;
    shadowPlane.receiveShadow = true;
    scene.add(shadowPlane);

    // Render-on-demand loop (0% idle CPU/GPU)
    // Gentle pull-off-shelf entrance from 0.84 -> targetZoom
    let curRotY = targetRotYRef.current - (compact ? 0 : 0.14);
    let curRotX = targetRotXRef.current;
    let curZoom = compact ? targetZoomRef.current : Math.min(targetZoomRef.current, 0.84);
    let curSlip = targetSlipRef.current;
    let rafId: number | null = null;
    let disposed = false;

    const renderFrame = () => {
      rafId = null;
      if (disposed) return;

      const damp = 0.18;
      curRotY += (targetRotYRef.current - curRotY) * damp;
      curRotX += (targetRotXRef.current - curRotX) * damp;
      curZoom += (targetZoomRef.current - curZoom) * damp;
      curSlip += (targetSlipRef.current - curSlip) * damp;

      pivot.rotation.y = curRotY;
      pivot.rotation.x = curRotX;
      camera.position.z = baseDist / curZoom;
      built.setSlipcoverSlide(curSlip);

      renderer.render(scene, camera);

      const settling =
        Math.abs(targetRotYRef.current - curRotY) > 0.002 ||
        Math.abs(targetRotXRef.current - curRotX) > 0.002 ||
        Math.abs(targetZoomRef.current - curZoom) > 0.002 ||
        Math.abs(targetSlipRef.current - curSlip) > 0.002;
      if (settling) {
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    const scheduleRender = () => {
      if (disposed || rafId !== null) return;
      rafId = requestAnimationFrame(renderFrame);
    };
    scheduleRenderRef.current = scheduleRender;
    scheduleRender();

    // Load real full-resolution side textures via bounded LRU manager
    const abort = new AbortController();
    const tier = compact ? 'shelf' : 'inspector';
    const acquiredUrls: string[] = [];

    const loadSide = async (url: string | null, apply: (tex: THREE.Texture) => void) => {
      if (!url) return;
      const tex = await textureManager.acquire(url, tier, abort.signal);
      if (tex && !disposed) {
        acquiredUrls.push(url);
        apply(tex);
        scheduleRender();
      }
    };

    let loadedRealBack = false;
    let loadedRealSpine = false;

    loadSide(sides.front, (t) => {
      built.setFrontTexture(t);
      // Sample the real front cover palette so procedural Spine & Back match cohesively
      const palette = sampleFrontTexturePalette(t);
      if (palette) {
        if (!sides.spine && !loadedRealSpine && !spineColor) {
          const matchedSpine = createProceduralSpineTexture({
            title: name,
            caseType: resolved.effectiveCaseType,
            formats: Array.isArray(physicalFormat) ? physicalFormat : undefined,
            spineColor: palette.leftEdgeHex,
            spineColorAccent,
            caseColor,
            releaseYear,
            resolution: compact ? 'shelf' : 'inspector',
          });
          activeProcSpineTex?.dispose();
          activeProcSpineTex = matchedSpine;
          built.setSpineTexture(matchedSpine);
        }
        if (!sides.back && !loadedRealBack) {
          const matchedBack = createProceduralBackCoverTexture({
            title: name,
            synopsis,
            director,
            releaseYear,
            formats: Array.isArray(physicalFormat) ? physicalFormat : undefined,
            editionNotes,
            bgColor: palette.dominantHex,
            accentColor: palette.accentHex,
            barcode,
          });
          activeProcBackTex?.dispose();
          activeProcBackTex = matchedBack;
          built.setBackTexture(matchedBack);
        }
      }
    });
    loadSide(sides.back, (t) => {
      loadedRealBack = true;
      built.setBackTexture(t);
    });
    loadSide(sides.spine, (t) => {
      loadedRealSpine = true;
      built.setSpineTexture(t);
    });
    if (resolved.effectiveHasSlipcover && (sides.slipcover || sides.slipcoverBack || sides.slipcoverSpine)) {
      Promise.all([
        sides.slipcover ? textureManager.acquire(sides.slipcover, tier, abort.signal) : null,
        sides.slipcoverBack ? textureManager.acquire(sides.slipcoverBack, tier, abort.signal) : null,
        sides.slipcoverSpine ? textureManager.acquire(sides.slipcoverSpine, tier, abort.signal) : null,
      ]).then(([f, b, s]) => {
        if (disposed) return;
        if (f && sides.slipcover) acquiredUrls.push(sides.slipcover);
        if (b && sides.slipcoverBack) acquiredUrls.push(sides.slipcoverBack);
        if (s && sides.slipcoverSpine) acquiredUrls.push(sides.slipcoverSpine);
        built.setSlipcoverTextures(f, b, s);
        scheduleRender();
      });
    }

    // Pointer drag orbit + wheel zoom
    let isDragging = false;
    let lastX = 0;
    let lastY = 0;
    const onPointerDown = (e: PointerEvent) => {
      isDragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      renderer.domElement.style.cursor = 'grabbing';
      renderer.domElement.setPointerCapture(e.pointerId);
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!isDragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      targetRotYRef.current += dx * 0.01;
      targetRotXRef.current = Math.max(-0.85, Math.min(0.85, targetRotXRef.current + dy * 0.008));
      scheduleRender();
    };
    const onPointerUp = (e: PointerEvent) => {
      isDragging = false;
      renderer.domElement.style.cursor = 'grab';
      try {
        renderer.domElement.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      targetZoomRef.current = Math.max(0.65, Math.min(2.2, targetZoomRef.current - e.deltaY * 0.001));
      scheduleRender();
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointercancel', onPointerUp);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });

    const resizeObserver = new ResizeObserver(() => {
      if (disposed || !container) return;
      const w = Math.max(120, container.clientWidth);
      const h = Math.max(120, container.clientHeight);
      camera.aspect = w / h;
      baseDist = computeBaseDist(w, h);
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      scheduleRender();
    });
    resizeObserver.observe(container);

    return () => {
      disposed = true;
      abort.abort();
      if (rafId !== null) cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointercancel', onPointerUp);
      renderer.domElement.removeEventListener('wheel', onWheel);
      for (const u of acquiredUrls) textureManager.release(u, tier);
      procFrontTex.dispose();
      activeProcSpineTex?.dispose();
      activeProcBackTex?.dispose();
      envTarget.dispose();
      shadowGeo.dispose();
      shadowMat.dispose();
      built.dispose();
      renderer.dispose();
    };
  }, [
    name,
    resolved.effectiveCaseType,
    resolved.widthMm,
    resolved.heightMm,
    resolved.depthMm,
    resolved.effectiveHasSlipcover,
    caseColor,
    spineColor,
    spineColorAccent,
    sides.front,
    sides.back,
    sides.spine,
    sides.slipcover,
    sides.slipcoverBack,
    sides.slipcoverSpine,
    synopsis,
    director,
    releaseYear,
    editionNotes,
    barcode,
    compact,
  ]);

  const setAngle = (angle: keyof typeof ANGLE_PRESETS) => {
    targetRotYRef.current = ANGLE_PRESETS[angle].rotY;
    targetRotXRef.current = ANGLE_PRESETS[angle].rotX;
    targetZoomRef.current = ANGLE_PRESETS[angle].zoom;
    scheduleRenderRef.current();
  };

  if (webglFailed) {
    return (
      <div
        className={`flex flex-col items-center justify-center rounded-lg border border-subtle bg-surface-sunken p-4 text-center text-xs text-content-muted ${className}`}
      >
        {sides.front && (
          <img
            src={sides.front}
            alt={name}
            className="mb-2 max-h-48 rounded shadow-md object-contain"
          />
        )}
        <p className="font-medium text-content">{preset.shortLabel}</p>
        <p>
          {resolved.widthMm} × {resolved.heightMm} × {resolved.depthMm} mm
        </p>
        <p className="mt-1">3D WebGL preview is unavailable on this browser.</p>
      </div>
    );
  }

  return (
    <div className={`flex flex-col gap-2 ${className}`}>
      <div
        ref={containerRef}
        data-testid="case-3d-viewport"
        className={`relative w-full overflow-hidden rounded-lg bg-gradient-to-b from-slate-100 to-slate-200 dark:from-zinc-800 dark:to-zinc-900 border border-subtle ${
          viewportClassName || (compact ? 'h-72' : 'h-[58vh] min-h-[380px] max-h-[760px]')
        }`}
      />
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="inline-flex rounded-md border border-subtle bg-surface overflow-hidden">
          {(['front', 'spine', 'back', 'hero'] as const).map((a) => (
            <button
              key={a}
              type="button"
              onClick={() => setAngle(a)}
              className="px-2.5 py-1 capitalize text-content-muted hover:bg-surface-sunken hover:text-content transition-colors"
            >
              {a === 'hero' ? '3/4' : a}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          {resolved.effectiveHasSlipcover && (
            <button
              type="button"
              onClick={() => setSlipOff((prev) => !prev)}
              className={`rounded-md border px-2.5 py-1 font-medium transition-colors ${
                slipOff
                  ? 'border-primary-600 bg-primary-600 text-white'
                  : 'border-subtle bg-surface text-content hover:bg-surface-sunken'
              }`}
            >
              {slipOff ? 'Slipcover On' : 'Slide Slipcover Off'}
            </button>
          )}
          <span className="text-[11px] text-content-muted">
            {preset.shortLabel} · {resolved.widthMm}×{resolved.heightMm}×{resolved.depthMm}mm
          </span>
        </div>
      </div>
    </div>
  );
};

export default Case3DInspector;
