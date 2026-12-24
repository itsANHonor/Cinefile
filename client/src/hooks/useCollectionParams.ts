import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PhysicalFormat, SortField, SortOrder } from '../types';
import { PHYSICAL_FORMATS } from '../lib/formats';
import { CaseType, isValidCaseType } from '../lib/casePresets';

const VALID_SORT_FIELDS: SortField[] = [
  'title',
  'series_sort',
  'director_last_name',
  'release_date',
  'created_at',
  'physical_format',
];

const VALID_ORDERS: SortOrder[] = ['asc', 'desc'];
const VALID_TYPES: Array<'all' | 'movie' | 'tv_season'> = ['all', 'movie', 'tv_season'];

export type CollectionViewMode = 'grid' | 'movies' | 'shelf';

export interface CollectionParams {
  q: string;
  formats: PhysicalFormat[];
  genres: number[];
  decades: string[];
  editions: string[];
  versions: string[];
  caseTypes: CaseType[];
  hasSlipcover?: boolean;
  series: number[];
  director: string;
  actor: string;
  ratings: number[];
  type: 'all' | 'movie' | 'tv_season';
  archived: boolean;
  sortBy: SortField;
  sortOrder: SortOrder;
  view: CollectionViewMode;
}

export interface UseCollectionParamsOptions {
  defaultSortBy?: SortField;
  defaultSortOrder?: SortOrder;
}

function parseCommaList(value: string | null): string[] {
  if (!value) return [];
  return value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

function parseFormats(raw: string | null): PhysicalFormat[] {
  return parseCommaList(raw).filter((part): part is PhysicalFormat =>
    PHYSICAL_FORMATS.includes(part as PhysicalFormat)
  );
}

function parseGenres(raw: string | null): number[] {
  return parseCommaList(raw)
    .map((part) => Number(part))
    .filter((num) => Number.isInteger(num) && num > 0);
}

function parseDecades(raw: string | null): string[] {
  return parseCommaList(raw).filter((part) => /^\d{4}$/.test(part));
}

function parseRatings(raw: string | null): number[] {
  const seen = new Set<number>();
  for (const part of parseCommaList(raw)) {
    const num = Number(part);
    if (!Number.isFinite(num) || num < 0.5 || num > 5) continue;
    seen.add(Math.min(5, Math.max(0.5, Math.round(num * 2) / 2)));
  }
  return Array.from(seen).sort((a, b) => b - a);
}

function parseType(raw: string | null): 'all' | 'movie' | 'tv_season' {
  if (raw && VALID_TYPES.includes(raw as 'all' | 'movie' | 'tv_season')) {
    return raw as 'all' | 'movie' | 'tv_season';
  }
  return 'all';
}

function parseSort(
  raw: string | null,
  defaultSortBy: SortField,
  defaultSortOrder: SortOrder
): { sortBy: SortField; sortOrder: SortOrder } {
  if (!raw) {
    return { sortBy: defaultSortBy, sortOrder: defaultSortOrder };
  }
  const parts = raw.split('.');
  const sortBy = parts[0] as SortField;
  const sortOrder = (parts[1] as SortOrder) ?? 'asc';
  if (!VALID_SORT_FIELDS.includes(sortBy) || !VALID_ORDERS.includes(sortOrder)) {
    return { sortBy: defaultSortBy, sortOrder: defaultSortOrder };
  }
  return { sortBy, sortOrder };
}

export function useCollectionParams(options: UseCollectionParamsOptions = {}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const defaultSortBy = options.defaultSortBy ?? 'title';
  const defaultSortOrder = options.defaultSortOrder ?? 'asc';

  const rawQ = searchParams.get('q') ?? '';
  const rawFormat = searchParams.get('format');
  const rawGenre = searchParams.get('genre');
  const rawDecade = searchParams.get('decade');
  const rawEdition = searchParams.get('edition');
  const rawVersion = searchParams.get('version');
  const rawCaseType = searchParams.get('case_type');
  const rawSlipcover = searchParams.get('slipcover');
  const rawSeries = searchParams.get('series');
  const rawDirector = (searchParams.get('director') ?? '').trim();
  const rawActor = (searchParams.get('actor') ?? '').trim();
  const rawRating = searchParams.get('rating');
  const rawType = searchParams.get('type');
  const rawArchived = searchParams.get('archived');
  const rawSort = searchParams.get('sort');
  const rawView = searchParams.get('view');

  const formats = useMemo(() => parseFormats(rawFormat), [rawFormat]);
  const genres = useMemo(() => parseGenres(rawGenre), [rawGenre]);
  const decades = useMemo(() => parseDecades(rawDecade), [rawDecade]);
  const editions = useMemo(() => parseCommaList(rawEdition), [rawEdition]);
  const versions = useMemo(() => parseCommaList(rawVersion), [rawVersion]);
  const caseTypes = useMemo(
    () => parseCommaList(rawCaseType).filter(isValidCaseType),
    [rawCaseType]
  );
  const hasSlipcover = rawSlipcover === 'true' ? true : rawSlipcover === 'false' ? false : undefined;
  const series = useMemo(() => parseGenres(rawSeries), [rawSeries]);
  const ratings = useMemo(() => parseRatings(rawRating), [rawRating]);

  const params = useMemo<CollectionParams>(() => {
    const view: CollectionViewMode =
      rawView === 'shelf' ? 'shelf' : rawView === 'movies' ? 'movies' : 'grid';
    return {
      q: rawQ,
      formats,
      genres,
      decades,
      editions,
      versions,
      caseTypes,
      hasSlipcover,
      series,
      director: rawDirector,
      actor: rawActor,
      ratings,
      type: parseType(rawType),
      archived: rawArchived === 'true',
      ...parseSort(rawSort, defaultSortBy, defaultSortOrder),
      view,
    };
  }, [
    rawQ,
    formats,
    genres,
    decades,
    editions,
    versions,
    caseTypes,
    hasSlipcover,
    series,
    rawDirector,
    rawActor,
    ratings,
    rawType,
    rawArchived,
    rawSort,
    rawView,
    defaultSortBy,
    defaultSortOrder,
  ]);

  const setParams = useCallback(
    (updates: Partial<CollectionParams>) => {
      const next = new URLSearchParams(searchParams);

      if ('q' in updates) {
        const q = updates.q ?? '';
        if (q) next.set('q', q);
        else next.delete('q');
      }

      if ('formats' in updates) {
        const formats = updates.formats ?? [];
        if (formats.length) next.set('format', formats.join(','));
        else next.delete('format');
      }

      if ('genres' in updates) {
        const genres = updates.genres ?? [];
        if (genres.length) next.set('genre', genres.join(','));
        else next.delete('genre');
      }

      if ('decades' in updates) {
        const decades = updates.decades ?? [];
        if (decades.length) next.set('decade', decades.join(','));
        else next.delete('decade');
      }

      if ('editions' in updates) {
        const editions = updates.editions ?? [];
        if (editions.length) next.set('edition', editions.join(','));
        else next.delete('edition');
      }

      if ('versions' in updates) {
        const versions = updates.versions ?? [];
        if (versions.length) next.set('version', versions.join(','));
        else next.delete('version');
      }

      if ('caseTypes' in updates) {
        const caseTypes = updates.caseTypes ?? [];
        if (caseTypes.length) next.set('case_type', caseTypes.join(','));
        else next.delete('case_type');
      }

      if ('hasSlipcover' in updates) {
        if (updates.hasSlipcover === true) next.set('slipcover', 'true');
        else if (updates.hasSlipcover === false) next.set('slipcover', 'false');
        else next.delete('slipcover');
      }

      if ('series' in updates) {
        const series = updates.series ?? [];
        if (series.length) next.set('series', series.join(','));
        else next.delete('series');
      }

      if ('director' in updates) {
        const director = (updates.director ?? '').trim();
        if (director) next.set('director', director);
        else next.delete('director');
      }

      if ('actor' in updates) {
        const actor = (updates.actor ?? '').trim();
        if (actor) next.set('actor', actor);
        else next.delete('actor');
      }

      if ('ratings' in updates) {
        const ratings = updates.ratings ?? [];
        if (ratings.length) next.set('rating', ratings.join(','));
        else next.delete('rating');
      }

      if ('type' in updates) {
        const type = updates.type ?? 'all';
        if (type !== 'all') next.set('type', type);
        else next.delete('type');
      }

      if ('archived' in updates) {
        if (updates.archived) next.set('archived', 'true');
        else next.delete('archived');
      }

      if ('sortBy' in updates || 'sortOrder' in updates) {
        const sortBy = updates.sortBy ?? params.sortBy;
        const sortOrder = updates.sortOrder ?? params.sortOrder;
        if (sortBy === defaultSortBy && sortOrder === defaultSortOrder) {
          next.delete('sort');
        } else {
          next.set('sort', `${sortBy}.${sortOrder}`);
        }
      }

      if ('view' in updates) {
        const view = updates.view ?? 'grid';
        if (view === 'shelf' || view === 'movies') next.set('view', view);
        else next.delete('view');
      }

      const keys = Object.keys(updates);
      const onlySearch = keys.length === 1 && keys[0] === 'q';
      setSearchParams(next, { replace: onlySearch });
    },
    [searchParams, setSearchParams, params.sortBy, params.sortOrder, defaultSortBy, defaultSortOrder]
  );

  const clearAll = useCallback(() => {
    const next = new URLSearchParams();
    const currentView = searchParams.get('view');
    if (currentView === 'shelf' || currentView === 'movies') {
      next.set('view', currentView);
    }
    setSearchParams(next, { replace: false });
  }, [searchParams, setSearchParams]);

  return { params, setParams, clearAll };
}
