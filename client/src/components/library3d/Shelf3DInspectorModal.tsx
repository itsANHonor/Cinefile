import React, { useEffect } from 'react';
import { Shelf } from '../../types';
import { ModalShell } from '../ui/ModalShell';
import { Button } from '../ui/Button';
import Case3DInspector from './Case3DInspector';

interface Shelf3DInspectorModalProps {
  shelf: Shelf | null;
  placementIndex: number | null;
  isOpen: boolean;
  canEdit: boolean;
  onClose: () => void;
  onNavigateIndex: (nextIndex: number) => void;
  onViewDetails: (physicalItemId: number) => void;
}

const Shelf3DInspectorModal: React.FC<Shelf3DInspectorModalProps> = ({
  shelf,
  placementIndex,
  isOpen,
  canEdit,
  onClose,
  onNavigateIndex,
  onViewDetails,
}) => {
  const count = shelf?.placements.length || 0;
  const safeIdx =
    placementIndex !== null && count > 0
      ? Math.max(0, Math.min(count - 1, placementIndex))
      : 0;
  const placement = shelf && count > 0 ? shelf.placements[safeIdx] : null;
  const item = placement?.physical_item || null;

  useEffect(() => {
    if (!isOpen || !shelf || count <= 1) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') onNavigateIndex((safeIdx - 1 + count) % count);
      if (e.key === 'ArrowRight') onNavigateIndex((safeIdx + 1) % count);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, shelf, count, safeIdx, onNavigateIndex]);

  if (!isOpen || !shelf || !item) return null;

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      ariaLabelledBy="shelf-3d-inspector-title"
      panelClassName="w-[94vw] max-w-5xl"
    >
      <div className="flex flex-col">
        <div className="flex items-start justify-between gap-3 border-b border-subtle px-5 py-3.5">
          <div className="min-w-0">
            <h2 id="shelf-3d-inspector-title" className="truncate text-base font-semibold text-content">
              {item.name}
            </h2>
            <p className="text-xs text-content-muted">
              {shelf.display_name} · Position {safeIdx + 1} of {count}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1 text-content-muted hover:text-content"
          >
            ✕
          </button>
        </div>

        <div className="p-4 sm:p-5">
          <Case3DInspector
            name={item.name}
            physicalFormat={item.physical_format}
            editionNotes={item.edition_notes}
            caseType={item.case_type}
            hasSlipcover={item.has_slipcover}
            thicknessUnits={item.thickness_units}
            widthMm={item.width_mm}
            heightMm={item.height_mm}
            depthMm={item.depth_mm}
            caseColor={item.case_color}
            spineColor={item.spine_color}
            spineColorAccent={item.spine_color_accent}
            customImages={item.custom_images}
            customImageUrl={item.custom_image_url}
            coverArtUrl={(item as any).cover_art_url}
            initialAngle="hero"
            viewportClassName="h-[62vh] min-h-[380px] max-h-[780px]"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-subtle px-5 py-3">
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant="secondary"
              disabled={count <= 1}
              onClick={() => onNavigateIndex((safeIdx - 1 + count) % count)}
            >
              ← Prev
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={count <= 1}
              onClick={() => onNavigateIndex((safeIdx + 1) % count)}
            >
              Next →
            </Button>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              onClick={() => {
                onClose();
                onViewDetails(item.id);
              }}
            >
              {canEdit ? 'Details / Edit' : 'View Details'}
            </Button>
          </div>
        </div>
      </div>
    </ModalShell>
  );
};

export default Shelf3DInspectorModal;
