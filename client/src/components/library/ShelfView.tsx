import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useDroppable, useDndContext } from '@dnd-kit/core';
import { SortableContext, horizontalListSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Shelf, ShelfPlacement, STANDARD_UNIT_MM } from '../../types';
import { IconButton } from '../ui/IconButton';
import { getCoverFrame, getFramedImageStyle } from '../../lib/imageFrame';
import {
  DEFAULT_SPINE_COLOR,
  findSpinePhoto,
  getContrastColor,
  hexToRgba,
  resolveCaseColor,
  shouldUseSpinePhoto,
  SPINE_COVER_TINT_ALPHA,
} from '../../lib/spineColors';
import FramedImage from '../FramedImage';

const PX_PER_UNIT = 40;
const HOVER_OVERLAY_WIDTH = 180;
const HOVER_OVERLAY_MARGIN = 4;
const CASE_EDGE_HEIGHT_PX = 8;

/** Vertical glowing drop indicator line */
const DropIndicatorLine: React.FC = () => (
  <div className="flex-shrink-0 relative" style={{ width: '4px' }}>
    <div className="absolute inset-y-2 left-0 w-1 rounded-full bg-primary-500 shadow-[0_0_8px_2px_rgba(99,102,241,0.5)] animate-pulse" />
  </div>
);

interface ShelfViewProps {
  shelf: Shelf;
  isEditMode: boolean;
  matchingItemIds?: Set<number> | null;
  onEditShelf?: (shelf: Shelf) => void;
  onDeleteShelf?: (shelf: Shelf) => void;
  onRemovePlacement?: (placementId: number) => void;
  onItemClick?: (physicalItemId: number) => void;
  onSpineColorEdit?: (physicalItemId: number) => void;
  onTogglePin?: (placementId: number, isPinned: boolean) => void;
}

// Calibre-style spine item
const SortableShelfItem: React.FC<{
  placement: ShelfPlacement;
  isEditMode: boolean;
  isDimmed?: boolean;
  isHighlighted?: boolean;
  onRemove?: (placementId: number) => void;
  onClick?: (physicalItemId: number) => void;
  onSpineColorEdit?: (physicalItemId: number) => void;
  onTogglePin?: (placementId: number, isPinned: boolean) => void;
}> = ({ placement, isEditMode, isDimmed = false, isHighlighted = false, onRemove, onClick, onSpineColorEdit, onTogglePin }) => {
  const [isHovered, setIsHovered] = useState(false);
  const [overlayShiftX, setOverlayShiftX] = useState(0);
  const itemRef = useRef<HTMLDivElement | null>(null);

  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: `placement-${placement.id}`,
    data: {
      type: 'placement',
      placement,
    },
  });

  const setItemRefs = useCallback((node: HTMLDivElement | null) => {
    itemRef.current = node;
    setNodeRef(node);
  }, [setNodeRef]);

  useLayoutEffect(() => {
    if (!isHovered) return;

    const node = itemRef.current;
    if (!node) return;

    const scrollContainer = node.closest<HTMLElement>('[data-shelf-scroll-container]');

    const updateOverlayPosition = () => {
      if (!scrollContainer) {
        setOverlayShiftX(0);
        return;
      }

      const itemRect = node.getBoundingClientRect();
      const containerRect = scrollContainer.getBoundingClientRect();
      const itemCenterX = itemRect.left + itemRect.width / 2;
      const overlayLeft = itemCenterX - HOVER_OVERLAY_WIDTH / 2;
      const overlayRight = itemCenterX + HOVER_OVERLAY_WIDTH / 2;
      const minX = containerRect.left + HOVER_OVERLAY_MARGIN;
      const maxX = containerRect.right - HOVER_OVERLAY_MARGIN;

      let shift = 0;
      if (overlayLeft < minX) {
        shift = minX - overlayLeft;
      } else if (overlayRight > maxX) {
        shift = maxX - overlayRight;
      }

      setOverlayShiftX(shift);
    };

    updateOverlayPosition();
    window.addEventListener('resize', updateOverlayPosition);
    scrollContainer?.addEventListener('scroll', updateOverlayPosition, { passive: true });

    return () => {
      window.removeEventListener('resize', updateOverlayPosition);
      scrollContainer?.removeEventListener('scroll', updateOverlayPosition);
    };
  }, [isHovered]);

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0 : 1,
  };

  const item = placement.physical_item;
  if (!item) return null;

  const thickness = (item as any).thickness_units || 1;
  const spineWidth = Math.max(32, thickness * 40);
  const coverUrl = (item as any).custom_image_url || (item as any).cover_art_url;
  const coverFrame = (item as any).custom_image_url ? getCoverFrame(item as any) : undefined;
  const customSpineColor = (item as any).spine_color as string | undefined;
  const spineColor = customSpineColor || DEFAULT_SPINE_COLOR;
  const spineAccent = (item as any).spine_color_accent || (customSpineColor ? getContrastColor(customSpineColor) : '#f0f0f0');
  const caseColor = resolveCaseColor((item as any).case_color, (item as any).physical_format);
  const spinePhoto = findSpinePhoto((item as any).custom_images);
  const useSpinePhoto = shouldUseSpinePhoto((item as any).spine_display, (item as any).custom_images);
  const overlayOffsetDirection = overlayShiftX < 0 ? '-' : '+';
  const hoverOverlayStyle: React.CSSProperties = {
    width: `${HOVER_OVERLAY_WIDTH}px`,
    height: '270px',
    zIndex: 30,
    bottom: '-4px',
    left: `calc(50% ${overlayOffsetDirection} ${Math.abs(overlayShiftX)}px)`,
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    if (isEditMode && onSpineColorEdit) {
      e.preventDefault();
      onSpineColorEdit(item.id);
    }
  };

  return (
    <div
      ref={setItemRefs}
      style={{ ...style, width: `${spineWidth}px`, height: '260px', zIndex: isHovered ? 20 : isHighlighted ? 10 : 1 }}
      className={`relative flex-shrink-0 transition-opacity duration-200 ${isEditMode ? 'cursor-grab active:cursor-grabbing touch-none' : ''} ${isDragging ? 'z-50' : ''} ${isDimmed && !isDragging ? 'opacity-20 saturate-0' : ''}`}
      data-filter-state={isDimmed ? 'dimmed' : isHighlighted ? 'matched' : undefined}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onContextMenu={handleContextMenu}
      {...(isEditMode ? { ...attributes, ...listeners } : {})}
    >
      {/* Spine (default state) — spine photo if available, otherwise flat sleeve
          color with case-colored edge strips simulating the case shell edge-on */}
      <div
        role="button"
        tabIndex={0}
        aria-label={`Open details for ${item.name}`}
        className={`h-full w-full overflow-hidden border-r border-black/10 dark:border-white/10 cursor-pointer relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset ${
          isHighlighted ? 'ring-2 ring-primary-400 dark:ring-primary-300 ring-inset shadow-md' : ''
        }`}
        style={{ backgroundColor: spineColor }}
        onClick={() => onClick?.(item.id)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onClick?.(item.id);
          }
        }}
        title={`${item.name}${thickness > 1 ? ` (${thickness} units)` : ''}`}
      >
        {useSpinePhoto && spinePhoto ? (
          <img
            src={spinePhoto.url}
            alt=""
            className="absolute inset-0 h-full w-full object-cover"
            draggable={false}
          />
        ) : (
          <>
            {/* Bottom layer: cover art, tinted by the sampled sleeve color */}
            {coverUrl && (
              <img
                src={coverUrl}
                alt=""
                className="absolute inset-0 h-full w-full object-cover"
                style={getFramedImageStyle(coverFrame, { forceCover: true })}
                draggable={false}
              />
            )}
            {coverUrl && (
              <div
                className="absolute inset-0"
                style={{ background: hexToRgba(spineColor, SPINE_COVER_TINT_ALPHA) }}
                data-testid="spine-tint"
              />
            )}
            {/* Case shell edges, top and bottom */}
            <div
              className="absolute inset-x-0 top-0"
              style={{ height: `${CASE_EDGE_HEIGHT_PX}px`, backgroundColor: caseColor }}
              data-case-edge="top"
            />
            <div
              className="absolute inset-x-0 bottom-0"
              style={{ height: `${CASE_EDGE_HEIGHT_PX}px`, backgroundColor: caseColor }}
              data-case-edge="bottom"
            />
            {/* Vertical title text, kept clear of the case edges */}
            <div className="absolute inset-0 flex items-center justify-center">
              <span
                className="text-xs font-medium leading-tight select-none whitespace-nowrap overflow-hidden text-ellipsis max-h-full"
                style={{
                  color: spineAccent,
                  writingMode: 'vertical-rl',
                  transform: 'rotate(180deg)',
                  maxWidth: '100%',
                  padding: `${CASE_EDGE_HEIGHT_PX + 5}px 2px`,
                }}
              >
                {item.name}
              </span>
            </div>
          </>
        )}
      </div>

      {/* Hover: Expanded poster overlay */}
      {isHovered && coverUrl && !isDragging && (
        <div
          className="absolute bottom-0 left-1/2 -translate-x-1/2 pointer-events-none"
          style={hoverOverlayStyle}
        >
          <div className="relative w-full h-full rounded-md shadow-2xl overflow-hidden border-2 border-white/80 dark:border-gray-600 bg-neutral-900">
            <FramedImage
              frame={coverFrame}
              src={coverUrl}
              alt={item.name}
              className="w-full h-full object-cover"
              draggable={false}
            />
            {/* Title overlay at bottom */}
            <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/80 to-transparent p-1.5 pt-4">
              <p className="text-[10px] font-medium text-white leading-tight truncate">
                {item.name}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Hover: Expanded card for no-cover items */}
      {isHovered && !coverUrl && !isDragging && (
        <div
          className="absolute bottom-0 left-1/2 -translate-x-1/2 pointer-events-none"
          style={hoverOverlayStyle}
        >
          <div
            className="w-full h-full rounded-md shadow-2xl overflow-hidden border-2 border-white/80 dark:border-gray-600 flex flex-col items-center justify-center"
            style={{ backgroundColor: spineColor }}
          >
            <span
              className="text-xs font-semibold text-center px-2 leading-tight"
              style={{ color: spineAccent }}
            >
              {item.name}
            </span>
          </div>
        </div>
      )}

      {/* Pin toggle — pinned items stay in place during organization */}
      {isEditMode && onTogglePin && (
        <IconButton
          size="sm"
          variant="ghost"
          aria-label={placement.is_pinned ? `Unpin ${item.name}` : `Pin ${item.name} in place`}
          aria-pressed={placement.is_pinned}
          onClick={(e) => {
            e.stopPropagation();
            onTogglePin(placement.id, !placement.is_pinned);
          }}
          className={`absolute -top-2 -left-2 z-40 h-6 w-6 rounded-full p-0 shadow-md transition-opacity ${
            placement.is_pinned
              ? 'bg-amber-100 text-amber-600 opacity-100 hover:bg-amber-200 dark:bg-amber-900/60 dark:text-amber-400 dark:hover:bg-amber-800'
              : 'bg-surface text-content-muted opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 hover:text-amber-600 dark:hover:text-amber-400'
          }`}
          title={placement.is_pinned ? 'Pinned — click to unpin' : 'Pin in place during reorganization'}
        >
          <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill={placement.is_pinned ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={2} aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 4.5l-3 3-4.5 1.5L9 10.5 4 15.5 8.5 20 13.5 15l1.5 1.5L16.5 12l3-3m-4.5-4.5L19.5 9" />
          </svg>
        </IconButton>
      )}

      {/* Remove button */}
      {isEditMode && onRemove && (
        <IconButton
          size="sm"
          variant="danger"
          aria-label={`Remove ${item.name} from shelf`}
          onClick={(e) => {
            e.stopPropagation();
            onRemove(placement.id);
          }}
          className="absolute -top-2 -right-2 z-40 h-6 w-6 rounded-full p-0 opacity-0 shadow-md transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
          title="Remove from shelf"
        >
          <span aria-hidden="true">&times;</span>
        </IconButton>
      )}
    </div>
  );
};

/** Grip/drag handle icon */
const GripIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg className={className || 'w-4 h-4'} viewBox="0 0 24 24" fill="currentColor">
    <circle cx="9" cy="5" r="1.5" />
    <circle cx="15" cy="5" r="1.5" />
    <circle cx="9" cy="12" r="1.5" />
    <circle cx="15" cy="12" r="1.5" />
    <circle cx="9" cy="19" r="1.5" />
    <circle cx="15" cy="19" r="1.5" />
  </svg>
);

const ShelfView: React.FC<ShelfViewProps> = ({
  onTogglePin,
  shelf,
  isEditMode,
  matchingItemIds,
  onEditShelf,
  onDeleteShelf,
  onRemovePlacement,
  onItemClick,
  onSpineColorEdit,
}) => {
  const capacityPercent = shelf.capacity_units > 0
    ? Math.min(100, (shelf.used_units / shelf.capacity_units) * 100)
    : 0;
  const isOverCapacity = shelf.used_units > shelf.capacity_units;
  const widthMm = shelf.width_mm ?? shelf.capacity_units * STANDARD_UNIT_MM;
  const usedMm = shelf.used_units * STANDARD_UNIT_MM;
  const matchCount = matchingItemIds
    ? shelf.placements.filter((p) => p.physical_item && matchingItemIds.has(p.physical_item.id)).length
    : null;

  // Sortable: for reordering shelves within/between groups
  const {
    setNodeRef: setSortableRef,
    attributes: shelfAttributes,
    listeners: shelfListeners,
    transform: shelfTransform,
    transition: shelfTransition,
    isDragging: isShelfDragging,
  } = useSortable({
    id: `sortable-shelf-${shelf.id}`,
    data: { type: 'shelf', shelf },
    disabled: !isEditMode,
  });

  const shelfSortableStyle = {
    transform: CSS.Transform.toString(shelfTransform),
    transition: shelfTransition,
    opacity: isShelfDragging ? 0 : 1,
  };

  // Droppable: for accepting item drops onto this shelf
  const { isOver, setNodeRef: setDropRef } = useDroppable({
    id: `shelf-${shelf.id}`,
    data: {
      type: 'shelf',
      shelfId: shelf.id,
    },
  });

  // Track DnD context for cross-container drop indicators
  const { active, over } = useDndContext();
  const isItemDrag = active?.data.current?.type === 'placement' || active?.data.current?.type === 'unassigned-item';
  const activeIsFromThisShelf = active?.data.current?.type === 'placement'
    && active.data.current.placement.shelf_id === shelf.id;

  // Compute drop indicator position for cross-container drags
  let dropIndicatorIndex: number | null = null;
  if (isItemDrag && !activeIsFromThisShelf && over) {
    const overData = over.data.current;
    if (overData?.type === 'placement' && overData.placement.shelf_id === shelf.id) {
      const idx = shelf.placements.findIndex(p => `placement-${p.id}` === String(over.id));
      if (idx !== -1) dropIndicatorIndex = idx;
    } else if (String(over.id) === `shelf-${shelf.id}`) {
      dropIndicatorIndex = shelf.placements.length; // indicator at end
    }
  }

  const sortableIds = shelf.placements.map((p) => `placement-${p.id}`);

  const shelfVisualWidthPx = shelf.capacity_units * PX_PER_UNIT;

  return (
    <div ref={setSortableRef} style={shelfSortableStyle} className="mb-4">
      {/* Shelf header */}
      <div className="flex items-center justify-between mb-1.5">
        <div className="flex items-center gap-2">
          {/* Drag handle for shelf reordering */}
          {isEditMode && (
            <button
              type="button"
              {...shelfAttributes}
              {...shelfListeners}
              className="cursor-grab active:cursor-grabbing touch-none rounded p-0.5 text-content-muted hover:bg-surface-sunken hover:text-content focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              title="Drag to reorder shelf"
              aria-label={`Drag to reorder ${shelf.display_name}`}
            >
              <GripIcon className="h-3.5 w-3.5" />
            </button>
          )}
          <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300">
            {shelf.display_name}
          </h4>
          <span className={`text-xs px-1.5 py-0.5 rounded-full ${
            isOverCapacity
              ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400'
              : 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-400'
          }`}>
            {shelf.used_units} / {shelf.capacity_units} units
          </span>
          <span className="text-xs text-gray-400 dark:text-gray-500">
            ({usedMm.toFixed(1)}mm / {widthMm.toFixed(1)}mm)
          </span>
          {matchCount !== null && (
            <span
              className={`text-xs px-1.5 py-0.5 rounded-full font-medium ${
                matchCount > 0
                  ? 'bg-primary-100 text-primary-700 dark:bg-primary-900/40 dark:text-primary-300'
                  : 'bg-gray-100 text-gray-400 dark:bg-gray-800 dark:text-gray-500'
              }`}
            >
              {matchCount} {matchCount === 1 ? 'match' : 'matches'}
            </span>
          )}
        </div>

        {isEditMode && (
          <div className="flex items-center gap-1">
            <IconButton
              size="sm"
              variant="ghost"
              aria-label={`Edit ${shelf.display_name}`}
              onClick={() => onEditShelf?.(shelf)}
              title="Edit shelf"
            >
              <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
              </svg>
            </IconButton>
            <IconButton
              size="sm"
              variant="ghost"
              aria-label={`Delete ${shelf.display_name}`}
              onClick={() => onDeleteShelf?.(shelf)}
              title="Delete shelf"
              className="hover:text-red-600"
            >
              <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
              </svg>
            </IconButton>
          </div>
        )}
      </div>

      {/* Capacity bar */}
      <div
        className="h-1.5 bg-gray-200 dark:bg-gray-700 rounded-full mb-2 overflow-hidden"
        style={{ width: `${shelfVisualWidthPx}px`, maxWidth: '100%' }}
      >
        <div
          className={`h-full rounded-full transition-all duration-300 ${
            isOverCapacity
              ? 'bg-red-500'
              : capacityPercent > 80
              ? 'bg-amber-500'
              : 'bg-emerald-500'
          }`}
          style={{ width: `${Math.min(100, capacityPercent)}%` }}
        />
      </div>

      {/* Shelf visual - scrollable container for wide shelves */}
      <div className="overflow-x-auto" data-shelf-scroll-container>
        <div
          ref={setDropRef}
          className={`relative rounded-t-md overflow-visible transition-all ${
            isOver
              ? 'ring-2 ring-primary-400 dark:ring-primary-500 ring-inset'
              : ''
          }`}
          style={{ minWidth: `${shelfVisualWidthPx}px` }}
        >
          {/* Back panel - fixed to shelf capacity width */}
          <div
            className={`absolute top-0 left-0 bottom-0 rounded-t-md transition-colors ${
              isOver
                ? 'bg-primary-50 dark:bg-primary-900/20'
                : 'bg-gradient-to-b from-gray-100 to-gray-50 dark:from-gray-800 dark:to-gray-800/60'
            }`}
            style={{
              width: `${shelfVisualWidthPx}px`,
              boxShadow: 'inset 0 2px 8px rgba(0,0,0,0.06), inset 0 0 0 1px rgba(0,0,0,0.04)',
            }}
          />

          {shelf.placements.length === 0 ? (
            <div
              className="relative flex flex-col items-center justify-center min-h-[260px] border-2 border-dashed border-gray-200 dark:border-gray-700 rounded-t-md"
              style={{ width: `${shelfVisualWidthPx}px` }}
            >
              <svg className="w-8 h-8 text-gray-300 dark:text-gray-600 mb-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
              </svg>
              <p className="text-sm text-gray-400 dark:text-gray-500">
                {isEditMode ? 'Drag items here' : 'Empty shelf'}
              </p>
            </div>
          ) : (
            <SortableContext items={sortableIds} strategy={horizontalListSortingStrategy}>
              <div className="relative flex flex-nowrap min-h-[260px] items-end">
                {shelf.placements.map((placement, idx) => {
                  const itemId = placement.physical_item?.id;
                  const isFiltered = matchingItemIds !== undefined && matchingItemIds !== null;
                  const isMatch = isFiltered && itemId !== undefined ? matchingItemIds.has(itemId) : true;
                  return (
                    <React.Fragment key={placement.id}>
                      {dropIndicatorIndex === idx && <DropIndicatorLine />}
                      <SortableShelfItem
                        placement={placement}
                        isEditMode={isEditMode}
                        isDimmed={isFiltered && !isMatch}
                        isHighlighted={isFiltered && isMatch}
                        onRemove={onRemovePlacement}
                        onClick={onItemClick}
                        onSpineColorEdit={onSpineColorEdit}
                        onTogglePin={onTogglePin}
                      />
                    </React.Fragment>
                  );
                })}
                {dropIndicatorIndex === shelf.placements.length && <DropIndicatorLine />}
              </div>
            </SortableContext>
          )}

          {/* Shelf edge - wood-grain lip, fixed to shelf capacity width */}
          <div
            className="relative h-4 rounded-b-sm overflow-hidden"
            style={{
              width: `${shelfVisualWidthPx}px`,
              background: 'linear-gradient(to bottom, #a8936a 0%, #8b7355 30%, #7a6548 50%, #6d5a3e 70%, #5c4c35 100%)',
            }}
          >
            {/* Highlight line */}
            <div className="absolute top-0 left-0 right-0 h-px bg-white/20" />
            {/* Inner shadow */}
            <div className="absolute inset-0" style={{ boxShadow: 'inset 0 1px 2px rgba(0,0,0,0.2)' }} />
            {/* Dark mode variant overlay */}
            <div className="hidden dark:block absolute inset-0 bg-black/30" />
          </div>
        </div>
      </div>
    </div>
  );
};

export default ShelfView;
