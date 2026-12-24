import React, { useState } from 'react';
import { CollectionParams, CollectionViewMode } from '../hooks/useCollectionParams';
import { SortField } from '../types';
import FilterPanel, { countActiveFilters } from './FilterPanel';
import { formatStarString } from './LetterboxdBadge';
import { Chip } from './ui/Chip';
import { SEGMENTED_TRACK_CLASSES, segmentedItemClasses } from './ui/SegmentedControl';

export interface CollectionToolbarProps {
  params: CollectionParams;
  setParams: (p: Partial<CollectionParams>) => void;
  clearAll: () => void;
  searchInput: string;
  onSearchChange: (q: string) => void;
  availableGenres: Array<{ id: number; name: string }>;
  availableDecades: string[];
  availableEditions?: Array<{ tag: string; count?: number }>;
  availableVersions?: Array<{ tag: string; count?: number }>;
  availableCaseTypes?: Array<{ caseType: string; label: string; count?: number }>;
  slipcoverCount?: number;
  availableSeries?: Array<{ id: number; name: string; count?: number }>;
  availableRatings?: Array<{ rating: number; count?: number }>;
  resultCount?: number;
  isLoading?: boolean;
  showArchivedFilter?: boolean;
  viewMode?: CollectionViewMode;
  shelfActions?: React.ReactNode;
}

const MEDIA_TYPE_LABELS: Record<'all' | 'movie' | 'tv_season', string> = {
  all: 'All',
  movie: 'Movies',
  tv_season: 'TV Shows',
};

const SORT_OPTIONS: Array<{ field: SortField; label: string }> = [
  { field: 'title', label: 'Title' },
  { field: 'series_sort', label: 'Series' },
  { field: 'director_last_name', label: 'Director' },
  { field: 'release_date', label: 'Year' },
  { field: 'created_at', label: 'Added' },
];

const defaultSortOrder = (field: SortField) =>
  ['title', 'series_sort', 'director_last_name'].includes(field) ? 'asc' : 'desc';

const CollectionToolbar: React.FC<CollectionToolbarProps> = ({
  params,
  setParams,
  clearAll,
  searchInput,
  onSearchChange,
  availableGenres,
  availableDecades,
  availableEditions = [],
  availableVersions = [],
  availableCaseTypes = [],
  slipcoverCount,
  availableSeries = [],
  availableRatings = [],
  resultCount,
  isLoading,
  showArchivedFilter = false,
  viewMode = 'grid',
  shelfActions,
}) => {
  const [isFilterOpen, setIsFilterOpen] = useState(false);

  const selectedEditions = params.editions ?? [];
  const selectedVersions = params.versions ?? [];
  const selectedCaseTypes = params.caseTypes ?? [];
  const hasSlipcover = params.hasSlipcover;
  const selectedSeries = params.series ?? [];
  const selectedRatings = params.ratings ?? [];

  const activeFilterCount = countActiveFilters({
    format: params.formats,
    selectedGenres: params.genres,
    selectedDecades: params.decades,
    selectedEditions,
    selectedVersions,
    selectedCaseTypes,
    hasSlipcover,
    selectedSeries,
    director: params.director,
    actor: params.actor,
    selectedRatings,
    mediaType: params.type,
    archived: showArchivedFilter && params.archived,
  });
  const hasActiveFilters = activeFilterCount > 0 || Boolean(searchInput);

  const handleSortByChange = (newSortBy: SortField) => {
    if (newSortBy === params.sortBy) {
      setParams({ sortOrder: params.sortOrder === 'asc' ? 'desc' : 'asc' });
    } else {
      setParams({ sortBy: newSortBy, sortOrder: defaultSortOrder(newSortBy) });
    }
  };

  const handleSortOrderToggle = () => {
    setParams({ sortOrder: params.sortOrder === 'asc' ? 'desc' : 'asc' });
  };

  const genreName = (id: number) =>
    availableGenres.find((g) => g.id === id)?.name ?? `Genre ${id}`;

  const seriesName = (id: number) =>
    availableSeries.find((s) => s.id === id)?.name ?? `Series ${id}`;

  return (
    <div className="sticky top-16 lg:top-16 z-20 -mx-4 px-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8 py-2 bg-surface/85 backdrop-blur border-b border-subtle">
      <div className="flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <input
            type="search"
            inputMode="search"
            enterKeyHint="search"
            value={searchInput}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={viewMode === 'movies' ? 'Search titles...' : 'Search collection...'}
            className="w-full min-h-11 pl-10 pr-10 py-2 text-sm border border-subtle rounded-[--radius-control] bg-surface-raised text-content placeholder:text-content-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
          />
          <svg
            className="absolute left-3 top-2.5 h-5 w-5 text-content-muted"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
            />
          </svg>
          {searchInput && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              className="absolute right-3 top-2.5 h-5 w-5 text-content-muted hover:text-content"
              aria-label="Clear search"
            >
              <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M6 18L18 6M6 6l12 12"
                />
              </svg>
            </button>
          )}
        </div>

        <div
          role="group"
          aria-label="Filter by media type"
          className={`hidden sm:inline-flex flex-shrink-0 ${SEGMENTED_TRACK_CLASSES}`}
        >
          {(['all', 'movie', 'tv_season'] as const).map((type) => {
            const isSelected = params.type === type;
            return (
              <button
                key={type}
                type="button"
                aria-pressed={isSelected}
                disabled={isLoading}
                onClick={() => setParams({ type })}
                className={segmentedItemClasses(isSelected)}
              >
                {MEDIA_TYPE_LABELS[type]}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => setIsFilterOpen(true)}
          disabled={isLoading}
          className={`inline-flex min-h-[2.5rem] items-center gap-2 px-3 py-2 rounded-[--radius-control] text-sm font-medium border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:cursor-not-allowed disabled:opacity-50 ${
            activeFilterCount > 0
              ? 'border-primary-500 text-primary-700 bg-primary-50 hover:bg-primary-100 dark:border-primary-500/70 dark:text-primary-200 dark:bg-primary-900/35 dark:hover:bg-primary-900/50'
              : 'border-subtle text-content bg-surface-raised hover:bg-surface-sunken'
          }`}
          aria-haspopup="dialog"
          aria-expanded={isFilterOpen}
        >
          <svg
            className={`w-4 h-4 ${
              activeFilterCount > 0
                ? 'text-primary-600 dark:text-primary-300'
                : 'text-content-muted'
            }`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.879a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z"
            />
          </svg>
          <span>Filters</span>
          {activeFilterCount > 0 && (
            <span className="ml-0.5 px-1.5 py-0.5 text-xs font-semibold rounded-full bg-primary-600 text-white">
              {activeFilterCount}
            </span>
          )}
        </button>

        {viewMode === 'shelf' ? (
          shelfActions
        ) : (
          <>
            <div
              role="group"
              aria-label="Sort collection"
              className={`hidden lg:inline-flex flex-shrink-0 ${SEGMENTED_TRACK_CLASSES}`}
            >
              {SORT_OPTIONS.map(({ field, label }) => {
                const isSelected = params.sortBy === field;
                return (
                  <button
                    key={field}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => handleSortByChange(field)}
                    disabled={isLoading}
                    className={segmentedItemClasses(isSelected)}
                  >
                    <span>{label}</span>
                    {isSelected && (
                      <span aria-hidden="true" className="text-xs leading-none opacity-90">
                        {params.sortOrder === 'asc' ? '↑' : '↓'}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex lg:hidden items-center gap-1">
              <label htmlFor="sort-select" className="sr-only">
                Sort by
              </label>
              <select
                id="sort-select"
                value={params.sortBy}
                onChange={(e) => handleSortByChange(e.target.value as SortField)}
                disabled={isLoading}
                className="min-h-11 pl-2.5 pr-8 py-2 text-sm border border-subtle rounded-[--radius-control] bg-surface-raised text-content focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
              >
                {SORT_OPTIONS.map(({ field, label }) => (
                  <option key={field} value={field}>
                    {label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleSortOrderToggle}
                disabled={isLoading}
                aria-label="Toggle sort order"
                className="min-h-11 px-3 rounded-[--radius-control] border border-subtle bg-surface-raised text-content hover:bg-surface-sunken transition-colors"
              >
                {params.sortOrder === 'asc' ? '↑' : '↓'}
              </button>
            </div>
          </>
        )}
      </div>

      {hasActiveFilters && (
        <div className="flex items-center gap-2 mt-2 overflow-x-auto">
          {typeof resultCount === 'number' && (
            <span className="text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap" aria-live="polite">
              {resultCount} result{resultCount === 1 ? '' : 's'}
            </span>
          )}
          {showArchivedFilter && params.archived && (
            <Chip
              label="Archived"
              onRemove={() => setParams({ archived: false })}
            />
          )}
          {params.type !== 'all' && (
            <Chip
              label={MEDIA_TYPE_LABELS[params.type]}
              onRemove={() => setParams({ type: 'all' })}
            />
          )}
          {params.director && (
            <Chip
              label={`Director: ${params.director}`}
              onRemove={() => setParams({ director: '' })}
            />
          )}
          {params.actor && (
            <Chip
              label={`Cast: ${params.actor}`}
              onRemove={() => setParams({ actor: '' })}
            />
          )}
          {params.formats.map((fmt) => (
            <Chip
              key={fmt}
              label={fmt}
              onRemove={() => setParams({ formats: params.formats.filter((f) => f !== fmt) })}
            />
          ))}
          {params.genres.map((id) => (
            <Chip
              key={id}
              label={genreName(id)}
              onRemove={() => setParams({ genres: params.genres.filter((g) => g !== id) })}
            />
          ))}
          {params.decades.map((decade) => (
            <Chip
              key={decade}
              label={`${decade}s`}
              onRemove={() => setParams({ decades: params.decades.filter((d) => d !== decade) })}
            />
          ))}
          {selectedEditions.map((tag) => (
            <Chip
              key={tag}
              label={tag}
              onRemove={() =>
                setParams({
                  editions: selectedEditions.filter((e) => e.toLowerCase() !== tag.toLowerCase()),
                })
              }
            />
          ))}
          {selectedVersions.map((tag) => (
            <Chip
              key={`version-${tag}`}
              label={tag}
              onRemove={() =>
                setParams({
                  versions: selectedVersions.filter((v) => v.toLowerCase() !== tag.toLowerCase()),
                })
              }
            />
          ))}
          {selectedCaseTypes.map((ct) => {
            const label =
              availableCaseTypes.find((c) => c.caseType === ct)?.label || ct;
            return (
              <Chip
                key={`case-${ct}`}
                label={`Case: ${label}`}
                onRemove={() =>
                  setParams({
                    caseTypes: selectedCaseTypes.filter((c) => c !== ct),
                  })
                }
              />
            );
          })}
          {hasSlipcover !== undefined && (
            <Chip
              key="has-slipcover"
              label={hasSlipcover ? 'Slipcover' : 'No Slipcover'}
              onRemove={() => setParams({ hasSlipcover: undefined })}
            />
          )}
          {selectedSeries.map((id) => (
            <Chip
              key={`series-${id}`}
              label={seriesName(id)}
              onRemove={() =>
                setParams({
                  series: selectedSeries.filter((s) => s !== id),
                })
              }
            />
          ))}
          {selectedRatings.map((ratingValue) => (
            <Chip
              key={`rating-${ratingValue}`}
              label={`Rating: ${formatStarString(ratingValue)}`}
              onRemove={() =>
                setParams({
                  ratings: selectedRatings.filter((r) => r !== ratingValue),
                })
              }
            />
          ))}
          <button
            type="button"
            onClick={clearAll}
            className="text-xs font-medium text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200 underline underline-offset-2 whitespace-nowrap"
          >
            Clear all
          </button>
        </div>
      )}

      <FilterPanel
        isOpen={isFilterOpen}
        onClose={() => setIsFilterOpen(false)}
        format={params.formats}
        selectedGenres={params.genres}
        selectedDecades={params.decades}
        selectedEditions={selectedEditions}
        selectedVersions={selectedVersions}
        selectedCaseTypes={selectedCaseTypes}
        hasSlipcover={hasSlipcover}
        selectedSeries={selectedSeries}
        selectedRatings={selectedRatings}
        availableGenres={availableGenres}
        availableDecades={availableDecades}
        availableEditions={availableEditions}
        availableVersions={availableVersions}
        availableCaseTypes={availableCaseTypes}
        slipcoverCount={slipcoverCount}
        availableSeries={availableSeries}
        availableRatings={availableRatings}
        mediaType={params.type}
        archived={showArchivedFilter ? params.archived : false}
        showArchivedFilter={showArchivedFilter}
        onFormatChange={(format) => {
          const arr = Array.isArray(format) ? format : format === 'all' ? [] : [format];
          setParams({ formats: arr });
        }}
        onGenresChange={(genres) => setParams({ genres })}
        onDecadesChange={(decades) => setParams({ decades })}
        onEditionsChange={(editions) => setParams({ editions })}
        onVersionsChange={(versions) => setParams({ versions })}
        onCaseTypesChange={(caseTypes) => setParams({ caseTypes: caseTypes as any })}
        onHasSlipcoverChange={(hasSlipcover) => setParams({ hasSlipcover })}
        onSeriesChange={(series) => setParams({ series })}
        onRatingsChange={(ratings) => setParams({ ratings })}
        onMediaTypeChange={(type) => setParams({ type })}
        onArchivedChange={(archived) => setParams({ archived })}
        onClearFilters={clearAll}
        resultCount={resultCount}
      />
    </div>
  );
};

export default CollectionToolbar;
