import React from 'react';
import { PhysicalItem, SortField } from '../types';
import MediaCard from './MediaCard';
import CardGrid from './CardGrid';
import { computeGridRowsWithSeries } from '../lib/series';

interface MediaGridProps {
  physicalItems: PhysicalItem[];
  onItemClick: (item: PhysicalItem) => void;
  isEditMode?: boolean;
  isAuthenticated?: boolean;
  onEditItem?: (item: PhysicalItem) => void;
  onArchiveItem?: (itemId: number, archived: boolean, archiveReason: string | null) => Promise<void> | void;
  skeletonCount?: number;
  isLoadingMore?: boolean;
  sortBy?: SortField;
}

const MediaGrid: React.FC<MediaGridProps> = ({
  physicalItems,
  onItemClick,
  isEditMode = false,
  isAuthenticated = false,
  onEditItem,
  onArchiveItem,
  skeletonCount = 0,
  isLoadingMore = false,
  sortBy,
}) => (
  <CardGrid
    items={physicalItems}
    computeRows={computeGridRowsWithSeries}
    skeletonTestId="media-grid-skeleton"
    seriesUnitSingular="item"
    skeletonCount={skeletonCount}
    isLoadingMore={isLoadingMore}
    sortBy={sortBy}
    renderItem={(item) => (
      <MediaCard
        physicalItem={item}
        onClick={() => onItemClick(item)}
        isEditMode={isEditMode}
        isAuthenticated={isAuthenticated}
        onEdit={onEditItem}
        onArchive={onArchiveItem}
      />
    )}
  />
);

export default MediaGrid;
