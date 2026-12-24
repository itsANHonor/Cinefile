import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Shelf, STANDARD_UNIT_MM } from '../../types';
import {
  CASE_PRESETS,
  DEFAULT_CASE_GAP_MM,
  resolveItemDimensionsMm,
  resolveItemSidePhotos,
} from '../../lib/casePresets';
import { SCENE_SCALE } from '../../lib/three/caseGeometry';
import { buildCaseMesh, BuiltCase3D } from '../../lib/three/caseMeshBuilder';
import {
  createProceduralFrontCoverTexture,
  createProceduralSpineTexture,
  enqueueProceduralBuild,
} from '../../lib/three/proceduralTextures';
import { textureManager } from '../../lib/three/textureManager';
import { useShelf3DStage } from './Shelf3DStageProvider';

export type ShelfFacingMode = 'spines' | 'covers';
export type ShelfScaleMode = 'compact' | 'standard' | 'large';

const SCALE_HEIGHT_PX: Record<ShelfScaleMode, number> = {
  compact: 155,
  standard: 210,
  large: 270,
};

interface Shelf3DStripProps {
  shelf: Shelf;
  facing: ShelfFacingMode;
  scale: ShelfScaleMode;
  matchingItemIds?: Set<number> | null;
  onSelectPlacement?: (placementIndex: number) => void;
}

interface PlacedMeshEntry {
  placementIndex: number;
  physicalItemId: number;
  name: string;
  formatLabel: string;
  caseLabel: string;
  dimsLabel: string;
  xCenterMm: number;
  spanMm: number;
  heightMm: number;
  depthMm: number;
  frontUrl: string | null;
  spineUrl: string | null;
  slipFrontUrl: string | null;
  slipSpineUrl: string | null;
  built: BuiltCase3D;
  acquiredUrls: string[];
  procFrontTex: THREE.CanvasTexture | null;
  procSpineTex: THREE.CanvasTexture | null;
  texturesRequested: boolean;
  dimmed: boolean;
  exceedsHeight: boolean;
  hoverAmount: number;
}

/** Rewrite local /uploads/<file> to compact shelf LOD thumb and TMDb to w185. */
function toShelfLodUrl(url: string | null): string | null {
  if (!url) return null;
  const uploadMatch = url.match(/^\/uploads\/([^/?#]+)$/);
  if (uploadMatch) {
    return `/api/uploads/thumb/${encodeURIComponent(uploadMatch[1])}?w=256`;
  }
  if (url.includes('image.tmdb.org/t/p/')) {
    return url.replace(/\/t\/p\/(?:original|w\d+)\//, '/t/p/w185/');
  }
  return url;
}

const Shelf3DStrip: React.FC<Shelf3DStripProps> = ({
  shelf,
  facing,
  scale,
  matchingItemIds,
  onSelectPlacement,
}) => {
  const { webglSupported, envTexture, registerStrip, unregisterStrip, invalidate } = useShelf3DStage();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasBoxRef = useRef<HTMLDivElement>(null);
  const [isNearViewport, setIsNearViewport] = useState(false);
  const [hovered, setHovered] = useState<{
    name: string;
    caseLabel: string;
    formatLabel: string;
    dimsLabel: string;
    exceedsHeight: boolean;
    x: number;
    y: number;
  } | null>(null);

  const heightPx = SCALE_HEIGHT_PX[scale];
  const capacityMm = shelf.capacity_mm ?? shelf.width_mm ?? shelf.capacity_units * STANDARD_UNIT_MM;

  const layout = useMemo(() => {
    let cursorMm = 8; // left shelf margin
    let tallestMm = 171.5;
    let clearanceWarnings = 0;

    const entries = shelf.placements.map((p, idx) => {
      const item = p.physical_item;
      const resolved = resolveItemDimensionsMm({
        physical_format: item?.physical_format,
        edition_notes: item?.edition_notes,
        thickness_units: item?.thickness_units,
        width_mm: item?.width_mm,
        height_mm: item?.height_mm,
        depth_mm: item?.depth_mm,
        case_type: item?.case_type,
        has_slipcover: item?.has_slipcover,
        custom_images: item?.custom_images,
        custom_image_url: item?.custom_image_url,
      });
      const sides = resolveItemSidePhotos({
        custom_images: item?.custom_images,
        custom_image_url: item?.custom_image_url,
        cover_art_url: (item as any)?.cover_art_url,
      });
      const spanMm = facing === 'covers' ? resolved.depthMm + 8 : resolved.widthMm;
      const gapMm = facing === 'covers' ? 6 : DEFAULT_CASE_GAP_MM;
      const xCenterMm = cursorMm + spanMm / 2;
      cursorMm += spanMm + gapMm;
      if (resolved.heightMm > tallestMm) tallestMm = resolved.heightMm;

      const exceedsHeight =
        shelf.height_mm != null && shelf.height_mm > 0 && resolved.heightMm > shelf.height_mm;
      if (exceedsHeight) clearanceWarnings += 1;

      return {
        idx,
        placement: p,
        item,
        resolved,
        sides,
        xCenterMm,
        spanMm,
        exceedsHeight,
      };
    });

    const totalMm = Math.max(cursorMm + 8, capacityMm, 220);
    return { entries, totalMm, tallestMm, clearanceWarnings };
  }, [shelf.placements, shelf.height_mm, capacityMm, facing]);

  // Vertical IntersectionObserver virtualization (rootMargin 600px)
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setIsNearViewport(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => setIsNearViewport(entry.isIntersecting),
      { rootMargin: '600px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const entriesRef = useRef<PlacedMeshEntry[]>([]);
  const hoveredIdxRef = useRef<number | null>(null);
  const targetFacingRotRef = useRef<number>(facing === 'covers' ? 0 : Math.PI / 2);
  const cameraRef = useRef<THREE.OrthographicCamera | null>(null);

  useEffect(() => {
    targetFacingRotRef.current = facing === 'covers' ? 0 : Math.PI / 2;
    invalidate();
  }, [facing, invalidate]);

  useEffect(() => {
    if (!webglSupported || !isNearViewport || !canvasBoxRef.current) return;
    const container = canvasBoxRef.current;
    const scene = new THREE.Scene();
    if (envTexture) scene.environment = envTexture;

    const hemi = new THREE.HemisphereLight(0xffffff, 0x334155, 1.15);
    scene.add(hemi);
    const key = new THREE.DirectionalLight(0xfffaf0, 1.35);
    key.position.set(15, 30, 35);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xbfdbfe, 0.5);
    fill.position.set(-20, 10, 20);
    scene.add(fill);

    // Shelf plank baseline
    const plankDepth = 18;
    const plankThickness = 1.6;
    const plankGeo = new THREE.BoxGeometry(layout.totalMm * SCENE_SCALE + 40, plankThickness, plankDepth);
    const plankMat = new THREE.MeshStandardMaterial({
      color: 0x3b2f26,
      roughness: 0.78,
      metalness: 0.04,
    });
    const plank = new THREE.Mesh(plankGeo, plankMat);
    plank.position.set((layout.totalMm * SCENE_SCALE) / 2, -plankThickness / 2, -2);
    scene.add(plank);

    const worldHeight = Math.max(layout.tallestMm * SCENE_SCALE + 4.5, 22);
    const pxPerUnit = Math.max(4, (heightPx - 14) / worldHeight);
    const viewUnitsW = Math.max(10, (container.clientWidth || 800) / pxPerUnit);

    const camera = new THREE.OrthographicCamera(
      0,
      viewUnitsW,
      worldHeight - plankThickness,
      -plankThickness - 0.6,
      0.1,
      200
    );
    camera.position.set(0, 0, 50);
    camera.lookAt(0, 0, 0);
    cameraRef.current = camera;

    const abort = new AbortController();
    const builtEntries: PlacedMeshEntry[] = [];
    let currentRot = targetFacingRotRef.current;

    for (const row of layout.entries) {
      const item = row.item;
      if (!item) continue;
      const built = buildCaseMesh({
        caseType: row.resolved.effectiveCaseType,
        widthMm: row.resolved.widthMm,
        heightMm: row.resolved.heightMm,
        depthMm: row.resolved.depthMm,
        baseWidthMm: row.resolved.baseWidthMm,
        baseHeightMm: row.resolved.baseHeightMm,
        baseDepthMm: row.resolved.baseDepthMm,
        hasSlipcover: row.resolved.effectiveHasSlipcover,
        caseColor: item.case_color,
        spineColor: item.spine_color,
      });
      built.group.position.set(
        row.xCenterMm * SCENE_SCALE,
        (row.resolved.heightMm * SCENE_SCALE) / 2,
        0
      );
      built.group.rotation.y = currentRot;
      const isDimmed = Boolean(matchingItemIds && !matchingItemIds.has(item.id));
      if (isDimmed) {
        for (const m of [...built.bodyMaterials, ...built.slipcoverMaterials]) {
          m.transparent = true;
          m.opacity = 0.25;
        }
      }
      scene.add(built.group);

      const preset = CASE_PRESETS[row.resolved.effectiveCaseType];
      builtEntries.push({
        placementIndex: row.idx,
        physicalItemId: item.id,
        name: item.name,
        formatLabel: (item.physical_format || []).join(', '),
        caseLabel: preset.shortLabel,
        dimsLabel: `${row.resolved.widthMm} × ${row.resolved.heightMm} × ${row.resolved.depthMm} mm`,
        xCenterMm: row.xCenterMm,
        spanMm: row.spanMm,
        heightMm: row.resolved.heightMm,
        depthMm: row.resolved.depthMm,
        frontUrl: toShelfLodUrl(row.sides.front),
        spineUrl: toShelfLodUrl(row.sides.spine),
        slipFrontUrl: toShelfLodUrl(row.sides.slipcover),
        slipSpineUrl: toShelfLodUrl(row.sides.slipcoverSpine),
        built,
        acquiredUrls: [],
        procFrontTex: null,
        procSpineTex: null,
        texturesRequested: false,
        dimmed: isDimmed,
        exceedsHeight: row.exceedsHeight,
        hoverAmount: 0,
      });
    }
    entriesRef.current = builtEntries;

    // Horizontal frustum texture windowing: only bind LOD textures within visible window + 400mm buffer
    let disposed = false;
    const updateHorizontalWindow = () => {
      if (disposed || !cameraRef.current) return;
      const scrollPx = wrapperRef.current?.scrollLeft || 0;
      const viewW = container.clientWidth || 800;
      const startMm = scrollPx / pxPerUnit / SCENE_SCALE - 400;
      const endMm = (scrollPx + viewW) / pxPerUnit / SCENE_SCALE + 400;

      cameraRef.current.left = scrollPx / pxPerUnit;
      cameraRef.current.right = (scrollPx + viewW) / pxPerUnit;
      cameraRef.current.updateProjectionMatrix();

      for (const e of builtEntries) {
        const inWindow = e.xCenterMm + e.spanMm >= startMm && e.xCenterMm - e.spanMm <= endMm;
        if (inWindow && !e.texturesRequested) {
          e.texturesRequested = true;
          // Micro-batched procedural spine fallback if no scanned spine
          if (!e.spineUrl) {
            enqueueProceduralBuild(() => {
              if (disposed || !e.texturesRequested) return;
              const proc = createProceduralSpineTexture({
                title: e.name,
                caseType: layout.entries[e.placementIndex].resolved.effectiveCaseType,
                formats: layout.entries[e.placementIndex].item?.physical_format,
                spineColor: layout.entries[e.placementIndex].item?.spine_color,
                spineColorAccent: layout.entries[e.placementIndex].item?.spine_color_accent,
                resolution: 'shelf',
              });
              e.procSpineTex = proc;
              e.built.setSpineTexture(proc);
              invalidate();
            });
          } else {
            textureManager.acquire(e.spineUrl, 'shelf', abort.signal).then((tex) => {
              if (!tex || disposed || !e.texturesRequested) return;
              e.acquiredUrls.push(e.spineUrl!);
              e.built.setSpineTexture(tex);
              invalidate();
            });
          }
          if (e.frontUrl) {
            textureManager.acquire(e.frontUrl, 'shelf', abort.signal).then((tex) => {
              if (!tex || disposed || !e.texturesRequested) return;
              e.acquiredUrls.push(e.frontUrl!);
              e.built.setFrontTexture(tex);
              invalidate();
            });
          } else {
            enqueueProceduralBuild(() => {
              if (disposed || !e.texturesRequested) return;
              const procFront = createProceduralFrontCoverTexture({
                title: e.name,
                formats: layout.entries[e.placementIndex].item?.physical_format,
                bgColor: layout.entries[e.placementIndex].item?.spine_color,
                accentColor: layout.entries[e.placementIndex].item?.spine_color_accent,
                resolution: 'shelf',
              });
              e.procFrontTex = procFront;
              e.built.setFrontTexture(procFront);
              invalidate();
            });
          }
        } else if (!inWindow && e.texturesRequested) {
          e.texturesRequested = false;
          for (const u of e.acquiredUrls) textureManager.release(u, 'shelf');
          e.acquiredUrls = [];
          if (e.procFrontTex) {
            e.procFrontTex.dispose();
            e.procFrontTex = null;
          }
          if (e.procSpineTex) {
            e.procSpineTex.dispose();
            e.procSpineTex = null;
          }
        }
      }
      invalidate();
    };

    const stripId = `shelf-strip-${shelf.id}`;
    registerStrip(stripId, {
      element: container,
      scene,
      camera,
      onBeforeRender: () => {
        let animating = false;
        const rotDelta = targetFacingRotRef.current - currentRot;
        if (Math.abs(rotDelta) > 0.004) {
          currentRot += rotDelta * 0.22;
          animating = true;
        } else {
          currentRot = targetFacingRotRef.current;
        }
        for (const e of builtEntries) {
          e.built.group.rotation.y = currentRot;
          const targetHover = hoveredIdxRef.current === e.placementIndex ? 1 : 0;
          const hDelta = targetHover - e.hoverAmount;
          if (Math.abs(hDelta) > 0.01) {
            e.hoverAmount += hDelta * 0.25;
            animating = true;
          } else {
            e.hoverAmount = targetHover;
          }
          e.built.group.position.z = e.hoverAmount * 1.8; // +18mm pull-out on hover
        }
        return animating;
      },
    });

    const scrollEl = wrapperRef.current;
    scrollEl?.addEventListener('scroll', updateHorizontalWindow, { passive: true });
    const ro = new ResizeObserver(updateHorizontalWindow);
    ro.observe(container);
    updateHorizontalWindow();

    return () => {
      disposed = true;
      abort.abort();
      scrollEl?.removeEventListener('scroll', updateHorizontalWindow);
      ro.disconnect();
      unregisterStrip(stripId);
      for (const e of builtEntries) {
        for (const u of e.acquiredUrls) textureManager.release(u, 'shelf');
        e.procFrontTex?.dispose();
        e.procSpineTex?.dispose();
        e.built.dispose();
      }
      plankGeo.dispose();
      plankMat.dispose();
      entriesRef.current = [];
    };
  }, [
    webglSupported,
    envTexture,
    isNearViewport,
    layout,
    heightPx,
    shelf.id,
    matchingItemIds,
    registerStrip,
    unregisterStrip,
    invalidate,
  ]);

  const findEntryAtClientX = (clientX: number): PlacedMeshEntry | null => {
    const scrollEl = wrapperRef.current;
    const box = canvasBoxRef.current;
    if (!scrollEl || !box || !cameraRef.current) return null;
    const rect = box.getBoundingClientRect();
    const relX = clientX - rect.left;
    const camSpan = cameraRef.current.right - cameraRef.current.left;
    const worldX = cameraRef.current.left + (relX / Math.max(1, rect.width)) * camSpan;
    const mmX = worldX / SCENE_SCALE;
    return (
      entriesRef.current.find(
        (e) => mmX >= e.xCenterMm - e.spanMm / 2 - 1 && mmX <= e.xCenterMm + e.spanMm / 2 + 1
      ) || null
    );
  };

  const usedMm = shelf.used_mm ?? layout.entries.reduce((s, r) => s + r.resolved.widthMm + DEFAULT_CASE_GAP_MM, 0);
  const fillPct = capacityMm > 0 ? Math.min(100, Math.round((usedMm / capacityMm) * 100)) : 0;

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-content-muted">
        <div className="flex items-center gap-2">
          <span className="font-medium text-content">{shelf.display_name}</span>
          <span>
            {shelf.placements.length} {shelf.placements.length === 1 ? 'item' : 'items'}
          </span>
          {layout.clearanceWarnings > 0 && (
            <span className="rounded-full bg-amber-100 dark:bg-amber-900/40 px-2 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-200">
              {layout.clearanceWarnings} exceeds {shelf.height_mm}mm height
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <span>
            {Math.round(usedMm)} / {Math.round(capacityMm)} mm ({shelf.used_units}/{shelf.capacity_units}u)
          </span>
          <div className="h-1.5 w-20 overflow-hidden rounded-full bg-surface-sunken">
            <div
              className={`h-full rounded-full ${
                usedMm > capacityMm ? 'bg-red-500' : fillPct > 85 ? 'bg-amber-500' : 'bg-primary-500'
              }`}
              style={{ width: `${fillPct}%` }}
            />
          </div>
        </div>
      </div>

      <div
        ref={wrapperRef}
        className="relative w-full overflow-x-auto rounded-lg border border-subtle bg-gradient-to-b from-slate-100/60 to-slate-200/80 dark:from-zinc-900/60 dark:to-zinc-950/90"
        style={{ height: heightPx }}
        onPointerMove={(e) => {
          const hit = findEntryAtClientX(e.clientX);
          if (hit) {
            hoveredIdxRef.current = hit.placementIndex;
            setHovered({
              name: hit.name,
              caseLabel: hit.caseLabel,
              formatLabel: hit.formatLabel,
              dimsLabel: hit.dimsLabel,
              exceedsHeight: hit.exceedsHeight,
              x: e.clientX,
              y: e.clientY,
            });
          } else if (hoveredIdxRef.current !== null) {
            hoveredIdxRef.current = null;
            setHovered(null);
          }
          invalidate();
        }}
        onPointerLeave={() => {
          hoveredIdxRef.current = null;
          setHovered(null);
          invalidate();
        }}
        onClick={(e) => {
          const hit = findEntryAtClientX(e.clientX);
          if (hit) onSelectPlacement?.(hit.placementIndex);
        }}
      >
        {/* Fixed viewport-matched projection box rendered by Shelf3DStageProvider */}
        <div
          ref={canvasBoxRef}
          data-testid={`shelf-3d-strip-${shelf.id}`}
          className="sticky left-0 top-0 h-full w-full cursor-pointer"
        />
        {/* Invisible spacer so native horizontal scrollbar spans total shelf mm width */}
        <div
          className="pointer-events-none h-px"
          style={{ width: `${Math.max(100, layout.totalMm * (scale === 'compact' ? 1.05 : scale === 'large' ? 1.65 : 1.3))}px` }}
        />
      </div>

      {hovered && (
        <div
          className="pointer-events-none fixed z-50 rounded-lg border border-white/15 bg-zinc-900/95 px-2.5 py-1.5 text-xs text-white shadow-xl"
          style={{ left: hovered.x + 12, top: hovered.y - 54 }}
        >
          <div className="font-semibold">{hovered.name}</div>
          <div className="text-[11px] text-zinc-300">
            {hovered.caseLabel}
            {hovered.formatLabel ? ` · ${hovered.formatLabel}` : ''} · {hovered.dimsLabel}
          </div>
          {hovered.exceedsHeight && (
            <div className="text-[10px] text-amber-300">
              Exceeds shelf height ({shelf.height_mm}mm)
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default Shelf3DStrip;
