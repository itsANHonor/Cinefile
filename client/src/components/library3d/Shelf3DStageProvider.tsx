import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export interface ScissorStripEntry {
  element: HTMLElement;
  scene: THREE.Scene;
  camera: THREE.Camera;
  onBeforeRender?: () => boolean; // returns true if another frame is needed (animating)
}

interface Shelf3DStageContextValue {
  webglSupported: boolean;
  envTexture: THREE.Texture | null;
  registerStrip: (id: string, entry: ScissorStripEntry) => void;
  unregisterStrip: (id: string) => void;
  invalidate: () => void;
}

const Shelf3DStageContext = createContext<Shelf3DStageContextValue>({
  webglSupported: false,
  envTexture: null,
  registerStrip: () => {},
  unregisterStrip: () => {},
  invalidate: () => {},
});

export function useShelf3DStage(): Shelf3DStageContextValue {
  return useContext(Shelf3DStageContext);
}

interface Shelf3DStageProviderProps {
  enabled: boolean;
  children: React.ReactNode;
}

/**
 * Single shared WebGLRenderer using viewport + scissor clipping to render
 * all visible Shelf3DStrip instances through ONE WebGL context (safe even
 * across 400+ shelves, avoiding the browser's 8-16 context cap).
 *
 * Strictly render-on-demand (0% idle CPU/GPU when stationary).
 */
export const Shelf3DStageProvider: React.FC<Shelf3DStageProviderProps> = ({
  enabled,
  children,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stripsRef = useRef<Map<string, ScissorStripEntry>>(new Map());
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const rafRef = useRef<number | null>(null);
  const [webglSupported, setWebglSupported] = useState(true);
  const [envTexture, setEnvTexture] = useState<THREE.Texture | null>(null);

  const renderAll = useCallback(() => {
    rafRef.current = null;
    const renderer = rendererRef.current;
    const canvas = canvasRef.current;
    if (!renderer || !canvas) return;

    const width = window.innerWidth;
    const height = window.innerHeight;
    if (canvas.width !== Math.round(width * renderer.getPixelRatio()) ||
        canvas.height !== Math.round(height * renderer.getPixelRatio())) {
      renderer.setSize(width, height, false);
    }

    renderer.setScissorTest(false);
    renderer.clear(true, true, true);
    renderer.setScissorTest(true);

    let keepAnimating = false;
    for (const entry of stripsRef.current.values()) {
      const rect = entry.element.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) continue;
      if (rect.bottom < 0 || rect.top > height || rect.right < 0 || rect.left > width) {
        continue;
      }

      if (entry.onBeforeRender?.()) {
        keepAnimating = true;
      }

      const bottom = height - rect.bottom;
      renderer.setViewport(rect.left, bottom, rect.width, rect.height);
      renderer.setScissor(rect.left, bottom, rect.width, rect.height);
      renderer.render(entry.scene, entry.camera);
    }

    if (keepAnimating && rafRef.current === null) {
      rafRef.current = requestAnimationFrame(renderAll);
    }
  }, []);

  const invalidate = useCallback(() => {
    if (!enabled || rafRef.current !== null || !rendererRef.current) return;
    rafRef.current = requestAnimationFrame(renderAll);
  }, [enabled, renderAll]);

  const registerStrip = useCallback(
    (id: string, entry: ScissorStripEntry) => {
      stripsRef.current.set(id, entry);
      invalidate();
    },
    [invalidate]
  );

  const unregisterStrip = useCallback(
    (id: string) => {
      stripsRef.current.delete(id);
      invalidate();
    },
    [invalidate]
  );

  useEffect(() => {
    if (!enabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: true,
        powerPreference: 'low-power',
      });
    } catch {
      setWebglSupported(false);
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.04;
    renderer.autoClear = false;
    renderer.setClearColor(0x000000, 0);
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    rendererRef.current = renderer;

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    roomEnv.dispose();
    pmrem.dispose();
    setEnvTexture(envTarget.texture);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglSupported(false);
    };
    const onContextRestored = () => {
      setWebglSupported(true);
      invalidate();
    };
    const onScrollOrResize = () => invalidate();

    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);
    window.addEventListener('scroll', onScrollOrResize, { passive: true, capture: true });
    window.addEventListener('resize', onScrollOrResize, { passive: true });
    invalidate();

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
      envTarget.dispose();
      setEnvTexture(null);
      renderer.dispose();
      rendererRef.current = null;
    };
  }, [enabled, invalidate]);

  const contextValue = useMemo(
    () => ({
      webglSupported: enabled && webglSupported,
      envTexture,
      registerStrip,
      unregisterStrip,
      invalidate,
    }),
    [enabled, webglSupported, envTexture, registerStrip, unregisterStrip, invalidate]
  );

  return (
    <Shelf3DStageContext.Provider value={contextValue}>
      {children}
      {enabled && webglSupported && (
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          data-testid="shelf-3d-shared-canvas"
          className="pointer-events-none fixed inset-0 z-10 h-screen w-screen"
        />
      )}
    </Shelf3DStageContext.Provider>
  );
};

export default Shelf3DStageProvider;
