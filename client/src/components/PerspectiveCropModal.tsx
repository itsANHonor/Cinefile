import React, { useEffect, useMemo, useRef, useState } from 'react';
import { apiService } from '../services/api.service';
import { Point2D, warpQuadToImageData } from '../lib/perspectiveWarp';
import type { CoverAnalysisResult, CoverQuad2D } from '../types';
import { ModalShell } from './ui/ModalShell';
import { Button } from './ui/Button';

const SIDE_LABELS = [
  'Front',
  'Back',
  'Spine',
  'Slipcover',
  'Slipcover Back',
  'Slipcover Spine',
] as const;

type SplitMode = 'packshot' | 'fullwrap' | 'single';

interface PerspectiveCropModalProps {
  isOpen: boolean;
  imageUrl: string;
  initialLabel?: string;
  initialAnalysis?: CoverAnalysisResult | null;
  itemName?: string;
  onClose: () => void;
  onSaved?: (saved: { url: string; label: string }) => void;
  onSavedMultiple?: (
    saved: Array<{ url: string; label: string }>,
    spineColors?: { dominant: string; accent: string } | null
  ) => void;
  onUseOriginal?: () => void;
}

const SINGLE_LABELS = ['TL', 'TR', 'BR', 'BL'] as const;
const PACKSHOT_LABELS = ['TL', 'TC', 'TR', 'BR', 'BC', 'BL'] as const;

interface PreviewSpec {
  id: string;
  label: string;
  quad: CoverQuad2D;
  w: number;
  h: number;
}

/**
 * Multi-mode interactive cover extractor & perspective unwrap tool:
 *  - 3D Packshot Split (6 linked vertices: Spine + Front/Back with shared crease)
 *  - Full-Wrap 3-Panel Split (Back | Spine | Front draggable vertical fold guides)
 *  - Single-Side 4-Corner Unwrap (manual homography rectification)
 *
 * Automatically runs local CV analysis on open to pre-populate vertices and detect
 * baked-in Blu-ray / 4K top headers and studio floor reflections.
 */
const PerspectiveCropModal: React.FC<PerspectiveCropModalProps> = ({
  isOpen,
  imageUrl,
  initialLabel = 'Front',
  initialAnalysis = null,
  itemName,
  onClose,
  onSaved,
  onSavedMultiple,
  onUseOriginal,
}) => {
  const [mode, setMode] = useState<SplitMode>('single');
  const [label, setLabel] = useState(initialLabel);
  const [localSrcUrl, setLocalSrcUrl] = useState<string | null>(null);
  const [loadingSrc, setLoadingSrc] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [analysis, setAnalysis] = useState<CoverAnalysisResult | null>(initialAnalysis);
  const [stripHeader, setStripHeader] = useState(false);

  // Single-side 4-corner state
  const [singleCorners, setSingleCorners] = useState<CoverQuad2D>([
    { x: 0.1, y: 0.08 },
    { x: 0.9, y: 0.08 },
    { x: 0.9, y: 0.92 },
    { x: 0.1, y: 0.92 },
  ]);

  // 3D Packshot 6-vertex linked state: [TL, TC, TR, BR, BC, BL]
  const [packshotVerts, setPackshotVerts] = useState<
    [Point2D, Point2D, Point2D, Point2D, Point2D, Point2D]
  >([
    { x: 0.08, y: 0.14 },
    { x: 0.22, y: 0.07 },
    { x: 0.92, y: 0.07 },
    { x: 0.92, y: 0.9 },
    { x: 0.22, y: 0.9 },
    { x: 0.08, y: 0.83 },
  ]);
  const [spineSide, setSpineSide] = useState<'left' | 'right'>('left');
  const [includeFront, setIncludeFront] = useState(true);
  const [includeSpine, setIncludeSpine] = useState(true);
  const [includeBack, setIncludeBack] = useState(true);
  const [mainFaceLabel, setMainFaceLabel] = useState<'Front' | 'Back'>('Front');

  // Full-wrap [Back | Spine | Front] fold positions
  const [wrapBounds, setWrapBounds] = useState({
    xL: 0.03,
    xSL: 0.465,
    xSR: 0.535,
    xR: 0.97,
    yT: 0.05,
    yB: 0.95,
  });

  const [activeHandle, setActiveHandle] = useState<string | null>(null);
  const [imgVersion, setImgVersion] = useState(0);

  const imgRef = useRef<HTMLImageElement | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const previewRefs = useRef<Record<string, HTMLCanvasElement | null>>({});

  useEffect(() => {
    setLabel(initialLabel);
    if (initialLabel === 'Back') setMainFaceLabel('Back');
    else setMainFaceLabel('Front');
  }, [initialLabel]);

  const applyAnalysis = (res: CoverAnalysisResult) => {
    setAnalysis(res);
    if (res.localUrl) setLocalSrcUrl(res.localUrl);
    if (res.hasBakedInHeader) setStripHeader(true);

    if (res.archetype === 'angled_packshot_3d' && res.packshotVertices?.length === 6) {
      setMode('packshot');
      setPackshotVerts(res.packshotVertices);
      setSpineSide(res.spineSide === 'right' ? 'right' : 'left');
      setIncludeFront(true);
      setIncludeSpine(true);
      return;
    }

    if (res.archetype === 'flat_full_wrap' && res.faces.length === 3) {
      const back = res.faces.find((f) => f.label === 'Back')?.corners;
      const spine = res.faces.find((f) => f.label === 'Spine')?.corners;
      const front = res.faces.find((f) => f.label === 'Front')?.corners;
      if (back && spine && front) {
        setMode('fullwrap');
        setWrapBounds({
          xL: back[0].x,
          xSL: spine[0].x,
          xSR: spine[1].x,
          xR: front[1].x,
          yT: Math.max(0, res.trimRect.y),
          yB: Math.min(1, res.trimRect.y + res.trimRect.h),
        });
        setIncludeBack(true);
        setIncludeSpine(true);
        setIncludeFront(true);
        return;
      }
    }

    setMode('single');
    setSingleCorners([
      { x: res.trimRect.x, y: res.trimRect.y },
      { x: res.trimRect.x + res.trimRect.w, y: res.trimRect.y },
      { x: res.trimRect.x + res.trimRect.w, y: res.trimRect.y + res.trimRect.h },
      { x: res.trimRect.x, y: res.trimRect.y + res.trimRect.h },
    ]);
  };

  useEffect(() => {
    if (!isOpen || !imageUrl) return;
    setLoadError(null);
    setStripHeader(false);

    if (initialAnalysis) {
      applyAnalysis(initialAnalysis);
      if (!initialAnalysis.localUrl && (imageUrl.startsWith('/uploads/') || imageUrl.startsWith('data:'))) {
        setLocalSrcUrl(imageUrl);
      }
      return;
    }

    let cancelled = false;
    setLoadingSrc(true);
    apiService
      .analyzeCover(imageUrl)
      .then((res) => {
        if (cancelled) return;
        applyAnalysis(res);
      })
      .catch(async () => {
        // Fallback: download to /uploads so manual 4-corner edit still works
        try {
          if (imageUrl.startsWith('/uploads/') || imageUrl.startsWith('data:')) {
            if (!cancelled) setLocalSrcUrl(imageUrl);
          } else {
            const dl = await apiService.downloadRemoteCover(imageUrl);
            if (!cancelled) setLocalSrcUrl(dl.url);
          }
        } catch {
          if (!cancelled) setLoadError('Could not load source image for editing.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingSrc(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, imageUrl, initialAnalysis]);

  const activeFaces = useMemo<PreviewSpec[]>(() => {
    if (mode === 'packshot') {
      const [tl, tc, tr, br, bc, bl] = packshotVerts;
      const spineQuad: CoverQuad2D = spineSide === 'left' ? [tl, tc, bc, bl] : [tc, tr, br, bc];
      const mainQuad: CoverQuad2D = spineSide === 'left' ? [tc, tr, br, bc] : [tl, tc, bc, bl];
      const list: PreviewSpec[] = [];
      if (includeSpine) list.push({ id: 'spine', label: 'Spine', quad: spineQuad, w: 54, h: 220 });
      if (includeFront) list.push({ id: 'main', label: mainFaceLabel, quad: mainQuad, w: 150, h: 220 });
      return list;
    }
    if (mode === 'fullwrap') {
      const { xL, xSL, xSR, xR, yT, yB } = wrapBounds;
      const list: PreviewSpec[] = [];
      if (includeBack) {
        list.push({
          id: 'back',
          label: 'Back',
          quad: [
            { x: xL, y: yT },
            { x: xSL, y: yT },
            { x: xSL, y: yB },
            { x: xL, y: yB },
          ],
          w: 112,
          h: 160,
        });
      }
      if (includeSpine) {
        list.push({
          id: 'spine',
          label: 'Spine',
          quad: [
            { x: xSL, y: yT },
            { x: xSR, y: yT },
            { x: xSR, y: yB },
            { x: xSL, y: yB },
          ],
          w: 36,
          h: 160,
        });
      }
      if (includeFront) {
        list.push({
          id: 'front',
          label: 'Front',
          quad: [
            { x: xSR, y: yT },
            { x: xR, y: yT },
            { x: xR, y: yB },
            { x: xSR, y: yB },
          ],
          w: 112,
          h: 160,
        });
      }
      return list;
    }
    const isSp = label.toLowerCase().includes('spine');
    return [{ id: 'single', label, quad: singleCorners, w: isSp ? 64 : 176, h: isSp ? 300 : 240 }];
  }, [
    mode,
    packshotVerts,
    spineSide,
    includeSpine,
    includeFront,
    includeBack,
    mainFaceLabel,
    wrapBounds,
    singleCorners,
    label,
  ]);

  // Render live flat previews whenever vertices or mode change
  useEffect(() => {
    const img = imgRef.current;
    if (!img || !img.complete || img.naturalWidth === 0) return;

    const srcCanvas = document.createElement('canvas');
    // Limit preview raster to 640px for silky drag performance
    const scale = Math.min(1, 640 / Math.max(img.naturalWidth, img.naturalHeight));
    srcCanvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    srcCanvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const sctx = srcCanvas.getContext('2d');
    if (!sctx) return;
    sctx.drawImage(img, 0, 0, srcCanvas.width, srcCanvas.height);
    const srcImageData = sctx.getImageData(0, 0, srcCanvas.width, srcCanvas.height);

    for (const face of activeFaces) {
      const canvas = previewRefs.current[face.id];
      if (!canvas) continue;
      canvas.width = face.w;
      canvas.height = face.h;
      const pxCorners = face.quad.map((c) => ({
        x: c.x * srcCanvas.width,
        y: c.y * srcCanvas.height,
      })) as CoverQuad2D;
      const warped = warpQuadToImageData(
        srcImageData.data,
        srcCanvas.width,
        srcCanvas.height,
        pxCorners,
        face.w,
        face.h
      );
      if (!warped) continue;
      const pctx = canvas.getContext('2d');
      if (!pctx) continue;
      pctx.putImageData(new ImageData(new Uint8ClampedArray(warped), face.w, face.h), 0, 0);

      if (stripHeader && !face.label.toLowerCase().includes('spine') && analysis?.hasBakedInHeader) {
        pctx.fillStyle = 'rgba(0,0,0,0.45)';
        pctx.fillRect(0, 0, face.w, Math.round(face.h * 0.085));
      }
    }
  }, [activeFaces, localSrcUrl, imgVersion, stripHeader, analysis?.hasBakedInHeader]);

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!activeHandle || !stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));

    if (activeHandle.startsWith('s-')) {
      const idx = Number(activeHandle.slice(2));
      setSingleCorners((prev) => {
        const next = [...prev] as CoverQuad2D;
        next[idx] = { x: nx, y: ny };
        return next;
      });
    } else if (activeHandle.startsWith('p-')) {
      const idx = Number(activeHandle.slice(2));
      setPackshotVerts((prev) => {
        const next = [...prev] as [Point2D, Point2D, Point2D, Point2D, Point2D, Point2D];
        next[idx] = { x: nx, y: ny };
        return next;
      });
    } else if (activeHandle.startsWith('w-')) {
      const key = activeHandle.slice(2);
      setWrapBounds((prev) => {
        const next = { ...prev };
        if (key === 'xL') next.xL = Math.min(nx, prev.xSL - 0.02);
        if (key === 'xSL') next.xSL = Math.max(prev.xL + 0.02, Math.min(nx, prev.xSR - 0.02));
        if (key === 'xSR') next.xSR = Math.max(prev.xSL + 0.02, Math.min(nx, prev.xR - 0.02));
        if (key === 'xR') next.xR = Math.max(nx, prev.xSR + 0.02);
        if (key === 'yT') next.yT = Math.min(ny, prev.yB - 0.1);
        if (key === 'yB') next.yB = Math.max(ny, prev.yT + 0.1);
        return next;
      });
    }
  };

  const handleSave = async () => {
    if (!localSrcUrl || activeFaces.length === 0) return;
    setIsSaving(true);
    setLoadError(null);
    try {
      const cropTopRatio = stripHeader && analysis?.hasBakedInHeader ? 0.082 : 0;
      const res = await apiService.extractCoverSides({
        sourceUrl: localSrcUrl,
        itemName,
        faces: activeFaces.map((f) => ({
          label: f.label,
          corners: f.quad,
          cropTopRatio: f.label.toLowerCase().includes('spine') ? 0 : cropTopRatio,
        })),
      });
      const savedList = res.images.map((img) => ({ url: img.url, label: img.label }));
      if (onSavedMultiple) {
        onSavedMultiple(savedList, res.spineColors);
      } else if (onSaved && savedList[0]) {
        onSaved(savedList[0]);
      }
    } catch (err: any) {
      setLoadError(err?.response?.data?.error || err?.message || 'Failed to extract flat sides.');
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  const packshotSpinePoly = (
    spineSide === 'left'
      ? [packshotVerts[0], packshotVerts[1], packshotVerts[4], packshotVerts[5]]
      : [packshotVerts[1], packshotVerts[2], packshotVerts[3], packshotVerts[4]]
  )
    .map((p) => `${p.x * 100},${p.y * 100}`)
    .join(' ');
  const packshotMainPoly = (
    spineSide === 'left'
      ? [packshotVerts[1], packshotVerts[2], packshotVerts[3], packshotVerts[4]]
      : [packshotVerts[0], packshotVerts[1], packshotVerts[4], packshotVerts[5]]
  )
    .map((p) => `${p.x * 100},${p.y * 100}`)
    .join(' ');

  const singlePoly = singleCorners.map((c) => `${c.x * 100},${c.y * 100}`).join(' ');

  const startDrag = (handle: string) => (e: React.PointerEvent<HTMLElement>) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setActiveHandle(handle);
  };

  const detectionBanner =
    analysis?.archetype === 'angled_packshot_3d'
      ? `Detected angled 3D packshot (${analysis.confidence} confidence)${analysis.reflectionCutY ? ' — studio reflection trimmed' : ''}`
      : analysis?.archetype === 'flat_full_wrap'
        ? `Detected flat full-wrap scan [Back | Spine | Front]`
        : null;

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      ariaLabelledBy="perspective-crop-title"
      panelClassName="w-full max-w-5xl"
    >
      <div className="flex max-h-[92vh] flex-col">
        <div className="flex items-start justify-between gap-3 border-b border-subtle px-5 py-3.5">
          <div>
            <h2 id="perspective-crop-title" className="text-base font-semibold text-content">
              Split &amp; Rectify Cover Sides
            </h2>
            <p className="text-xs text-content-muted">
              Confirm or tweak the auto-detected edges below to extract crisp flat 3D textures.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1 text-content-muted hover:text-content"
          >
            ✕
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-subtle bg-surface-sunken/60 px-5 py-2">
          <div className="inline-flex rounded-md border border-subtle bg-surface p-0.5 text-xs">
            {(
              [
                { id: 'packshot', label: '3D Packshot (Spine + Front)' },
                { id: 'fullwrap', label: 'Full-Wrap (Back | Spine | Front)' },
                { id: 'single', label: 'Single Side (4-Corner)' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMode(opt.id)}
                className={`rounded px-2.5 py-1 font-medium transition-colors ${
                  mode === opt.id
                    ? 'bg-primary-600 text-white'
                    : 'text-content-muted hover:text-content'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {detectionBanner && (
            <span className="rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
              {detectionBanner}
            </span>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {loadingSrc && (
            <p className="py-12 text-center text-sm text-content-muted">
              Analyzing cover geometry…
            </p>
          )}
          {loadError && (
            <p className="mb-3 rounded bg-red-500/10 px-3 py-2 text-xs text-red-400">
              {loadError}
            </p>
          )}

          {localSrcUrl && !loadingSrc && (
            <div className="grid grid-cols-1 lg:grid-cols-[1fr_280px] gap-4 items-start">
              <div className="flex items-center justify-center rounded-lg border border-subtle bg-black p-5">
                {/* Shrink-to-fit stage matching exact rendered image pixels 1:1 (no letterbox offset!) */}
                <div
                  ref={stageRef}
                  onPointerMove={handlePointerMove}
                  onPointerUp={() => setActiveHandle(null)}
                  onPointerCancel={() => setActiveHandle(null)}
                  className="relative inline-block select-none leading-none"
                >
                  <img
                    ref={imgRef}
                    src={localSrcUrl}
                    alt="Cover source"
                    crossOrigin="anonymous"
                    draggable={false}
                    onLoad={() => setImgVersion((v) => v + 1)}
                    className="block h-auto w-auto max-h-[56vh] max-w-full"
                  />

                  {/* SVG Overlay */}
                  <svg
                    className="pointer-events-none absolute inset-0 h-full w-full"
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                  >
                    {mode === 'packshot' && (
                      <>
                        <polygon
                          points={packshotSpinePoly}
                          fill="rgba(245,158,11,0.18)"
                          stroke="#f59e0b"
                          strokeWidth="0.6"
                        />
                        <polygon
                          points={packshotMainPoly}
                          fill="rgba(59,130,246,0.14)"
                          stroke="#60a5fa"
                          strokeWidth="0.6"
                        />
                        <line
                          x1={packshotVerts[1].x * 100}
                          y1={packshotVerts[1].y * 100}
                          x2={packshotVerts[4].x * 100}
                          y2={packshotVerts[4].y * 100}
                          stroke="#fbbf24"
                          strokeWidth="0.7"
                          strokeDasharray="2 1.5"
                        />
                      </>
                    )}
                    {mode === 'fullwrap' && (
                      <>
                        <rect
                          x={wrapBounds.xL * 100}
                          y={wrapBounds.yT * 100}
                          width={(wrapBounds.xSL - wrapBounds.xL) * 100}
                          height={(wrapBounds.yB - wrapBounds.yT) * 100}
                          fill="rgba(168,85,247,0.16)"
                          stroke="#c084fc"
                          strokeWidth="0.5"
                        />
                        <rect
                          x={wrapBounds.xSL * 100}
                          y={wrapBounds.yT * 100}
                          width={(wrapBounds.xSR - wrapBounds.xSL) * 100}
                          height={(wrapBounds.yB - wrapBounds.yT) * 100}
                          fill="rgba(245,158,11,0.22)"
                          stroke="#f59e0b"
                          strokeWidth="0.5"
                        />
                        <rect
                          x={wrapBounds.xSR * 100}
                          y={wrapBounds.yT * 100}
                          width={(wrapBounds.xR - wrapBounds.xSR) * 100}
                          height={(wrapBounds.yB - wrapBounds.yT) * 100}
                          fill="rgba(59,130,246,0.16)"
                          stroke="#60a5fa"
                          strokeWidth="0.5"
                        />
                      </>
                    )}
                    {mode === 'single' && (
                      <polygon
                        points={singlePoly}
                        fill="rgba(59,130,246,0.16)"
                        stroke="#60a5fa"
                        strokeWidth="0.6"
                      />
                    )}
                  </svg>

                  {/* Draggable Handles (ringed target with crisp center dot so exact corners remain visible) */}
                  {mode === 'packshot' &&
                    packshotVerts.map((v, idx) => {
                      const isCrease = idx === 1 || idx === 4;
                      return (
                        <button
                          key={PACKSHOT_LABELS[idx]}
                          type="button"
                          onPointerDown={startDrag(`p-${idx}`)}
                          style={{ left: `${v.x * 100}%`, top: `${v.y * 100}%` }}
                          className={`absolute -translate-x-1/2 -translate-y-1/2 flex h-6 w-6 cursor-grab items-center justify-center rounded-full border-2 shadow-lg active:cursor-grabbing ${
                            isCrease
                              ? 'border-amber-300 bg-amber-500/35'
                              : 'border-sky-200 bg-primary-600/35'
                          }`}
                          title={PACKSHOT_LABELS[idx]}
                          aria-label={`Vertex ${PACKSHOT_LABELS[idx]}`}
                        >
                          <span className="h-1.5 w-1.5 rounded-full bg-white shadow" />
                        </button>
                      );
                    })}

                  {mode === 'fullwrap' && (
                    <>
                      {(
                        [
                          { k: 'xL', x: wrapBounds.xL, color: 'bg-purple-500', title: 'Left edge' },
                          { k: 'xSL', x: wrapBounds.xSL, color: 'bg-amber-500', title: 'Spine left fold' },
                          { k: 'xSR', x: wrapBounds.xSR, color: 'bg-amber-500', title: 'Spine right fold' },
                          { k: 'xR', x: wrapBounds.xR, color: 'bg-primary-600', title: 'Right edge' },
                        ] as const
                      ).map((g) => (
                        <button
                          key={g.k}
                          type="button"
                          onPointerDown={startDrag(`w-${g.k}`)}
                          style={{ left: `${g.x * 100}%`, top: '50%' }}
                          className={`absolute -translate-x-1/2 -translate-y-1/2 flex h-10 w-3.5 cursor-ew-resize items-center justify-center rounded-full border border-white ${g.color} shadow-lg`}
                          aria-label={g.title}
                          title={g.title}
                        />
                      ))}
                      <button
                        type="button"
                        onPointerDown={startDrag('w-yT')}
                        style={{ left: '50%', top: `${wrapBounds.yT * 100}%` }}
                        className="absolute -translate-x-1/2 -translate-y-1/2 h-3.5 w-12 cursor-ns-resize rounded-full border border-white bg-zinc-700 shadow-lg"
                        aria-label="Top edge"
                      />
                      <button
                        type="button"
                        onPointerDown={startDrag('w-yB')}
                        style={{ left: '50%', top: `${wrapBounds.yB * 100}%` }}
                        className="absolute -translate-x-1/2 -translate-y-1/2 h-3.5 w-12 cursor-ns-resize rounded-full border border-white bg-zinc-700 shadow-lg"
                        aria-label="Bottom edge"
                      />
                    </>
                  )}

                  {mode === 'single' &&
                    singleCorners.map((c, idx) => (
                      <button
                        key={SINGLE_LABELS[idx]}
                        type="button"
                        onPointerDown={startDrag(`s-${idx}`)}
                        style={{ left: `${c.x * 100}%`, top: `${c.y * 100}%` }}
                        className="absolute -translate-x-1/2 -translate-y-1/2 flex h-6 w-6 cursor-grab items-center justify-center rounded-full border-2 border-sky-200 bg-primary-600/35 shadow-lg active:cursor-grabbing"
                        title={SINGLE_LABELS[idx]}
                        aria-label={`Corner ${SINGLE_LABELS[idx]}`}
                      >
                        <span className="h-1.5 w-1.5 rounded-full bg-white shadow" />
                      </button>
                    ))}
                </div>
              </div>

              {/* Right Sidebar: Controls + Live Flat Previews */}
              <div className="space-y-3 rounded-lg border border-subtle bg-surface-sunken p-3">
                {mode === 'packshot' && (
                  <div className="space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-content">Spine side</span>
                      <button
                        type="button"
                        onClick={() => setSpineSide((s) => (s === 'left' ? 'right' : 'left'))}
                        className="rounded border border-subtle bg-surface px-2 py-0.5 text-[11px] hover:bg-surface-sunken"
                      >
                        {spineSide === 'left' ? 'Left (Flip)' : 'Right (Flip)'}
                      </button>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-content">Main face</span>
                      <select
                        value={mainFaceLabel}
                        onChange={(e) => setMainFaceLabel(e.target.value as 'Front' | 'Back')}
                        className="rounded border border-subtle bg-surface px-2 py-0.5 text-[11px]"
                      >
                        <option value="Front">Front</option>
                        <option value="Back">Back</option>
                      </select>
                    </div>
                    <div className="flex gap-3 pt-1">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={includeSpine}
                          onChange={(e) => setIncludeSpine(e.target.checked)}
                        />
                        <span>Spine</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={includeFront}
                          onChange={(e) => setIncludeFront(e.target.checked)}
                        />
                        <span>{mainFaceLabel}</span>
                      </label>
                    </div>
                  </div>
                )}

                {mode === 'fullwrap' && (
                  <div className="flex gap-3 text-xs">
                    <label className="flex items-center gap-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeBack}
                        onChange={(e) => setIncludeBack(e.target.checked)}
                      />
                      <span>Back</span>
                    </label>
                    <label className="flex items-center gap-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeSpine}
                        onChange={(e) => setIncludeSpine(e.target.checked)}
                      />
                      <span>Spine</span>
                    </label>
                    <label className="flex items-center gap-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeFront}
                        onChange={(e) => setIncludeFront(e.target.checked)}
                      />
                      <span>Front</span>
                    </label>
                  </div>
                )}

                {mode === 'single' && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-content">
                      Output Side
                    </label>
                    <select
                      value={label}
                      onChange={(e) => setLabel(e.target.value)}
                      className="w-full rounded border border-subtle bg-surface px-2 py-1.5 text-xs text-content"
                    >
                      {SIDE_LABELS.map((l) => (
                        <option key={l} value={l}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {analysis?.hasBakedInHeader && (
                  <label className="flex items-center gap-2 rounded border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={stripHeader}
                      onChange={(e) => setStripHeader(e.target.checked)}
                    />
                    <span>
                      Strip baked-in {analysis.hasBakedInHeader === 'uhd' ? '4K UHD' : 'Blu-ray'}{' '}
                      top banner
                    </span>
                  </label>
                )}

                <p className="text-[11px] font-medium text-content-muted text-center">
                  Live Flat Preview
                </p>
                <div className="flex items-end justify-center gap-2">
                  {activeFaces.map((f) => (
                    <div key={f.id} className="text-center space-y-1">
                      <canvas
                        ref={(el) => {
                          previewRefs.current[f.id] = el;
                        }}
                        className="mx-auto max-h-48 w-auto rounded border border-subtle bg-black"
                      />
                      <span className="block text-[10px] font-medium text-content-muted">
                        {f.label}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-subtle px-5 py-3">
          <div>
            {onUseOriginal && (
              <Button variant="secondary" onClick={onUseOriginal} disabled={isSaving}>
                Use Original As-Is
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button
              isLoading={isSaving}
              disabled={!localSrcUrl || loadingSrc || activeFaces.length === 0}
              onClick={handleSave}
            >
              Save {activeFaces.length} Flat {activeFaces.length === 1 ? 'Side' : 'Sides'}
            </Button>
          </div>
        </div>
      </div>
    </ModalShell>
  );
};

export default PerspectiveCropModal;
