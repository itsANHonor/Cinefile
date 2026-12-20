import React from 'react';
import { CollectionMedia, SortField } from '../types';
import MovieCard from './MovieCard';
import CardGrid from './CardGrid';
import { computeMediaGridRowsWithSeries } from '../lib/series';

interface MovieGridProps {
  movies: CollectionMedia[];
  onMovieClick: (movie: CollectionMedia) => void;
  isEditMode?: boolean;
  isAuthenticated?: boolean;
  onEditMovie?: (movie: CollectionMedia) => void;
  isArchivedView?: boolean;
  skeletonCount?: number;
  isLoadingMore?: boolean;
  sortBy?: SortField;
}

const MovieGrid: React.FC<MovieGridProps> = ({
  movies,
  onMovieClick,
  isEditMode = false,
  isAuthenticated = false,
  onEditMovie,
  isArchivedView = false,
  skeletonCount = 0,
  isLoadingMore = false,
  sortBy,
}) => (
  <CardGrid
    items={movies}
    computeRows={computeMediaGridRowsWithSeries}
    skeletonTestId="movie-grid-skeleton"
    seriesUnitSingular="title"
    skeletonCount={skeletonCount}
    isLoadingMore={isLoadingMore}
    sortBy={sortBy}
    renderItem={(movie) => (
      <MovieCard
        media={movie}
        onClick={() => onMovieClick(movie)}
        isEditMode={isEditMode}
        isAuthenticated={isAuthenticated}
        onEdit={onEditMovie}
        isArchivedView={isArchivedView}
      />
    )}
  />
);

export default MovieGrid;
