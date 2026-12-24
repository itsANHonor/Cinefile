import React, { useState } from 'react';
import { apiService } from '../services/api.service';
import { PHYSICAL_FORMATS } from '../lib/formats';
import type { CoverCandidate, CustomImage } from '../types';
import { Button } from './ui/Button';
import { Spinner } from './ui/Spinner';

export interface SelectedPhysicalReleasePayload {
  itemName: string;
  formats: string[];
  editionNotes: string;
  asin: string | null;
  storeLink: { label: string; url: string } | null;
  images: CustomImage[];
  tmdbMatch: {
    id: number;
    title: string;
    media_type: 'movie' | 'tv';
    release_date: string;
    poster_url: string | null;
    overview: string;
  };
  packagingHints?: string[];
}

interface PhysicalItemSearchPanelProps {
  onComplete: (payload: SelectedPhysicalReleasePayload) => void;
  onCancel?: () => void;
}

const FORMAT_CHIPS = ['4K UHD', 'Blu-ray', 'Steelbook', 'Criterion', 'Arrow Video', 'DVD'];
const EXAMPLE_QUERIES = ['Dune Part Two 4K Steelbook', 'Parasite Criterion', 'Conan the Destroyer Arrow'];

const SOURCE_BADGE: Record<string, { label: string; cls: string }> = {
  bluray: { label: 'Blu-ray.com', cls: 'bg-blue-600/90 text-white' },
  amazon: { label: 'Amazon', cls: 'bg-amber-500/90 text-gray-950 font-bold' },
  url: { label: 'URL', cls: 'bg-purple-600/90 text-white' },
};

function looksLikeUrlOrAsin(raw: string): boolean {
  const t = raw.trim();
  return /^https?:\/\//i.test(t) || /^[A-Z0-9]{10}$/i.test(t);
}

const PhysicalItemSearchPanel: React.FC<PhysicalItemSearchPanelProps> = ({
  onComplete,
  onCancel,
}) => {
  const [query, setQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'bluray' | 'amazon'>('all');
  const [results, setResults] = useState<CoverCandidate[]>([]);
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failedImgs, setFailedImgs] = useState<Record<string, boolean>>({});

  // Inline confirmation step state
  const [selectedCandidate, setSelectedCandidate] = useState<CoverCandidate | null>(null);
  const [parsing, setParsing] = useState(false);
  const [itemName, setItemName] = useState('');
  const [formats, setFormats] = useState<string[]>(['Blu-ray']);
  const [editionTags, setEditionTags] = useState<string[]>([]);
  const [asin, setAsin] = useState<string | null>(null);
  const [storeLink, setStoreLink] = useState<{ label: string; url: string } | null>(null);
  const [tmdbMatches, setTmdbMatches] = useState<
    Array<{
      id: number;
      title: string;
      media_type: 'movie' | 'tv';
      release_date: string;
      poster_url: string | null;
      overview: string;
    }>
  >([]);
  const [selectedMatchIdx, setSelectedMatchIdx] = useState(0);
  const [tmdbQuery, setTmdbQuery] = useState('');
  const [searchingTmdb, setSearchingTmdb] = useState(false);
  const [fetchAllSides, setFetchAllSides] = useState(true);
  const [continuing, setContinuing] = useState(false);

  const runSearch = async (rawQuery: string) => {
    const trimmed = rawQuery.trim();
    if (!trimmed) return;
    setSearching(true);
    setError(null);
    setHasSearched(true);
    setFailedImgs({});
    setSelectedCandidate(null);
    try {
      if (looksLikeUrlOrAsin(trimmed)) {
        const res = await apiService.extractCoversFromUrl(trimmed);
        setResults(res.results || []);
      } else {
        const res = await apiService.searchCovers(trimmed, ['bluray', 'amazon']);
        setResults(res.results || []);
      }
    } catch (err: any) {
      setError(
        err?.response?.data?.error ||
          'Could not search physical releases right now. Try a different query or paste a product URL/ASIN.'
      );
      setResults([]);
    } finally {
      setSearching(false);
    }
  };

  const handleToggleChip = (chip: string) => {
    const escaped = chip.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`\\b${escaped}\\b`, 'i');
    const next = regex.test(query)
      ? query.replace(regex, '').replace(/\s+/g, ' ').trim()
      : `${query.trim()} ${chip}`.trim();
    setQuery(next);
    if (next) runSearch(next);
  };

  const handlePickCandidate = async (candidate: CoverCandidate) => {
    setSelectedCandidate(candidate);
    setParsing(true);
    setError(null);
    setSelectedMatchIdx(0);
    try {
      const res = await apiService.parsePhysicalRelease({
        title: candidate.title,
        subtitle: candidate.subtitle,
        productUrl: candidate.productUrl,
        asin: candidate.asin,
        source: candidate.source,
      });
      setItemName(res.parsed.suggestedItemName || candidate.title);
      setFormats(res.parsed.suggestedFormats.length > 0 ? res.parsed.suggestedFormats : ['Blu-ray']);
      setEditionTags(res.parsed.suggestedEditionTags || []);
      setAsin(res.asin);
      setStoreLink(res.storeLink);
      setTmdbMatches(res.tmdbMatches || []);
      setTmdbQuery(res.parsed.cleanedQuery || candidate.title);
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Could not parse release details.');
      setItemName(candidate.title);
      setFormats(['Blu-ray']);
      setEditionTags([]);
      setAsin(candidate.asin || null);
      setStoreLink(
        candidate.productUrl
          ? {
              label: candidate.source === 'amazon' ? 'Amazon' : 'Blu-ray.com',
              url: candidate.productUrl,
            }
          : null
      );
      setTmdbMatches([]);
      setTmdbQuery(candidate.title);
    } finally {
      setParsing(false);
    }
  };

  const handleRefineTmdb = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = tmdbQuery.trim();
    if (!q) return;
    setSearchingTmdb(true);
    try {
      const res = await apiService.searchMovies(q, 1);
      const next = (res.results || []).slice(0, 6).map((m: any) => ({
        id: m.id,
        title: m.title,
        media_type: 'movie' as const,
        release_date: m.release_date || '',
        poster_url: m.poster_path ? `https://image.tmdb.org/t/p/w500${m.poster_path}` : null,
        overview: m.overview || '',
      }));
      setTmdbMatches(next);
      setSelectedMatchIdx(0);
    } catch {
      setError('Could not search TMDb titles.');
    } finally {
      setSearchingTmdb(false);
    }
  };

  const handleToggleFormat = (fmt: string) => {
    setFormats((prev) =>
      prev.includes(fmt) ? (prev.length > 1 ? prev.filter((f) => f !== fmt) : prev) : [...prev, fmt]
    );
  };

  const handleContinue = async () => {
    const match = tmdbMatches[selectedMatchIdx];
    if (!selectedCandidate || !match) return;
    setContinuing(true);
    setError(null);
    try {
      const collectedImages: CustomImage[] = [];
      let packagingHints: string[] | undefined;

      // Optionally pull multi-side release bundle (Front, Back, Spine, Slipcover)
      const bundleTarget = selectedCandidate.productUrl || selectedCandidate.asin;
      if (fetchAllSides && bundleTarget) {
        try {
          const bundle = await apiService.extractReleaseBundle(bundleTarget);
          packagingHints = bundle.packagingHints;
          const wanted = bundle.images.filter((img) => {
            const l = img.suggestedLabel.toLowerCase();
            return !l.startsWith('gallery ') && l !== 'overview';
          });
          if (wanted.length > 0) {
            const dl = await apiService.downloadCoverBundle(
              wanted.slice(0, 8).map((w) => ({ url: w.url, label: w.suggestedLabel }))
            );
            for (const img of dl.images) {
              collectedImages.push({ url: img.url, label: img.label });
            }
          }
        } catch {
          // Non-fatal: fall back to single candidate cover below
        }
      }

      if (collectedImages.length === 0) {
        try {
          const saved = await apiService.downloadRemoteCover(selectedCandidate.url);
          collectedImages.push({ url: saved.url, label: 'Front' });
        } catch {
          // Proceed even if remote image download fails
        }
      }

      onComplete({
        itemName: itemName.trim() || selectedCandidate.title,
        formats,
        editionNotes: editionTags.join(', '),
        asin,
        storeLink,
        images: collectedImages,
        tmdbMatch: match,
        packagingHints,
      });
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Could not prepare this physical item.');
    } finally {
      setContinuing(false);
    }
  };

  const visibleResults = results.filter((r) => {
    if (failedImgs[r.id]) return false;
    if (sourceFilter === 'all') return true;
    return r.source === sourceFilter;
  });

  // Inline Step 2: Confirm release details & linked TMDb title
  if (selectedCandidate) {
    const activeMatch = tmdbMatches[selectedMatchIdx] || null;
    return (
      <div className="space-y-5">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setSelectedCandidate(null)}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-600 hover:text-gray-900 dark:text-gray-300 dark:hover:text-white"
          >
            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
            Back to results
          </button>
          <span className="text-xs text-gray-500 dark:text-gray-400">
            Step 2 of 2 · Confirm release match
          </span>
        </div>

        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-800 dark:bg-red-900/30 dark:text-red-300">
            {error}
          </div>
        )}

        {parsing ? (
          <div className="flex flex-col items-center justify-center py-14 gap-3 text-sm text-gray-500 dark:text-gray-400">
            <Spinner />
            <span>Parsing release metadata &amp; matching title…</span>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-[180px_1fr] gap-5">
            <div className="space-y-2">
              <div className="aspect-[2/3] overflow-hidden rounded-lg border border-gray-200 bg-gray-100 dark:border-gray-700 dark:bg-gray-900">
                <img
                  src={selectedCandidate.thumbnailUrl || selectedCandidate.url}
                  alt={selectedCandidate.title}
                  className="h-full w-full object-contain p-1"
                />
              </div>
              {selectedCandidate.productUrl && (
                <a
                  href={selectedCandidate.productUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block text-center text-xs text-primary-600 hover:underline dark:text-primary-400"
                >
                  Open on {selectedCandidate.source === 'amazon' ? 'Amazon' : 'Blu-ray.com'} ↗
                </a>
              )}
            </div>

            <div className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                  Item Name
                </label>
                <input
                  type="text"
                  value={itemName}
                  onChange={(e) => setItemName(e.target.value)}
                  className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100"
                />
              </div>

              <div>
                <span className="mb-1.5 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                  Detected Formats
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {PHYSICAL_FORMATS.slice(0, 6).map((fmt) => {
                    const active = formats.includes(fmt);
                    return (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => handleToggleFormat(fmt)}
                        className={`rounded-full px-2.5 py-1 text-xs font-medium border transition-colors ${
                          active
                            ? 'border-primary-600 bg-primary-600 text-white'
                            : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200'
                        }`}
                      >
                        {fmt}
                      </button>
                    );
                  })}
                </div>
              </div>

              {editionTags.length > 0 && (
                <div>
                  <span className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                    Detected Edition Tags
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {editionTags.map((tag) => (
                      <span
                        key={tag}
                        className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2.5 py-0.5 text-xs text-gray-800 dark:bg-gray-700 dark:text-gray-200"
                      >
                        {tag}
                        <button
                          type="button"
                          onClick={() => setEditionTags((prev) => prev.filter((t) => t !== tag))}
                          className="text-gray-400 hover:text-gray-700 dark:hover:text-white"
                          aria-label={`Remove ${tag}`}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-2 rounded-lg border border-gray-200 bg-gray-50/70 p-3 dark:border-gray-700 dark:bg-gray-900/40">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-gray-800 dark:text-gray-200">
                    Link to Movie / Show
                  </span>
                  <form onSubmit={handleRefineTmdb} className="flex gap-1.5">
                    <input
                      type="text"
                      value={tmdbQuery}
                      onChange={(e) => setTmdbQuery(e.target.value)}
                      placeholder="Refine title..."
                      className="w-40 rounded border border-gray-300 bg-white px-2 py-1 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100"
                    />
                    <button
                      type="submit"
                      disabled={searchingTmdb}
                      className="rounded border border-gray-300 bg-white px-2 py-1 text-xs font-medium text-gray-700 hover:bg-gray-100 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200"
                    >
                      {searchingTmdb ? '…' : 'Find'}
                    </button>
                  </form>
                </div>

                {tmdbMatches.length === 0 ? (
                  <p className="text-xs text-amber-700 dark:text-amber-300">
                    No automatic title match found. Use the box above to link the movie or show.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto pr-1">
                    {tmdbMatches.map((m, idx) => {
                      const active = idx === selectedMatchIdx;
                      const year = m.release_date ? m.release_date.slice(0, 4) : '';
                      return (
                        <button
                          key={`${m.media_type}-${m.id}`}
                          type="button"
                          onClick={() => setSelectedMatchIdx(idx)}
                          className={`flex items-center gap-2 rounded-lg border p-1.5 text-left transition-colors ${
                            active
                              ? 'border-primary-600 bg-primary-50/70 ring-1 ring-primary-500 dark:bg-primary-950/30'
                              : 'border-gray-200 bg-white hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800'
                          }`}
                        >
                          {m.poster_url ? (
                            <img
                              src={m.poster_url}
                              alt={m.title}
                              className="h-11 w-8 shrink-0 rounded object-cover"
                            />
                          ) : (
                            <div className="h-11 w-8 shrink-0 rounded bg-gray-200 dark:bg-gray-700" />
                          )}
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-gray-900 dark:text-gray-100">
                              {m.title}
                            </p>
                            <p className="text-[11px] text-gray-500 dark:text-gray-400">
                              {year || 'Unknown year'} · {m.media_type === 'tv' ? 'TV' : 'Movie'}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {(selectedCandidate.productUrl || selectedCandidate.asin) && (
                <label className="flex items-center gap-2 text-xs text-gray-700 dark:text-gray-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={fetchAllSides}
                    onChange={(e) => setFetchAllSides(e.target.checked)}
                    className="rounded border-gray-300 text-primary-600"
                  />
                  <span>Also fetch Back, Spine &amp; Slipcover artwork when available</span>
                </label>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                {onCancel && (
                  <Button variant="secondary" onClick={onCancel} disabled={continuing}>
                    Cancel
                  </Button>
                )}
                <Button
                  isLoading={continuing}
                  disabled={!activeMatch}
                  onClick={handleContinue}
                >
                  Continue to Item Details
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          runSearch(query);
        }}
        className="space-y-3"
      >
        <div className="flex gap-2">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search editions (e.g. Dune 4K Steelbook) or paste an Amazon / Blu-ray.com URL or ASIN…"
            aria-label="Search physical items"
            autoFocus
            className="flex-1 rounded-lg border border-gray-300 bg-white px-3.5 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100"
          />
          <Button type="submit" isLoading={searching} disabled={!query.trim()}>
            Search
          </Button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs text-gray-500 dark:text-gray-400">Filter:</span>
            {FORMAT_CHIPS.map((chip) => {
              const escaped = chip.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
              const active = new RegExp(`\\b${escaped}\\b`, 'i').test(query);
              return (
                <button
                  key={chip}
                  type="button"
                  onClick={() => handleToggleChip(chip)}
                  className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                    active
                      ? 'border-primary-500 bg-primary-100 text-primary-800 dark:bg-primary-900/50 dark:text-primary-200'
                      : 'border-gray-200 bg-gray-100 text-gray-700 hover:bg-gray-200 dark:border-gray-600 dark:bg-gray-700/70 dark:text-gray-300'
                  }`}
                >
                  {active ? `✓ ${chip}` : `+ ${chip}`}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1 rounded-lg bg-gray-100 p-0.5 dark:bg-gray-700/70">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'bluray', label: 'Blu-ray.com' },
                { id: 'amazon', label: 'Amazon' },
              ] as const
            ).map((src) => (
              <button
                key={src.id}
                type="button"
                onClick={() => setSourceFilter(src.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  sourceFilter === src.id
                    ? 'bg-white text-gray-900 shadow-sm dark:bg-gray-800 dark:text-gray-100'
                    : 'text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-200'
                }`}
              >
                {src.label}
              </button>
            ))}
          </div>
        </div>
      </form>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-800 dark:bg-red-900/30 dark:text-red-300">
          {error}
        </div>
      )}

      {searching ? (
        <div className="flex flex-col items-center justify-center py-14 gap-3 text-sm text-gray-500 dark:text-gray-400">
          <Spinner />
          <span>Searching Blu-ray.com &amp; Amazon for physical releases…</span>
        </div>
      ) : !hasSearched ? (
        <div className="rounded-xl border border-dashed border-gray-300 bg-gray-50/50 px-6 py-10 text-center dark:border-gray-700 dark:bg-gray-900/30">
          <p className="text-sm font-medium text-gray-800 dark:text-gray-200">
            Search exact physical releases from Blu-ray.com &amp; Amazon
          </p>
          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
            Find SteelBooks, Criterion editions, and box sets — or paste an Amazon/Blu-ray.com link or 10-character ASIN to auto-fill formats, artwork, and links.
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {EXAMPLE_QUERIES.map((ex) => (
              <button
                key={ex}
                type="button"
                onClick={() => {
                  setQuery(ex);
                  runSearch(ex);
                }}
                className="rounded-full border border-gray-300 bg-white px-3 py-1 text-xs text-gray-700 hover:border-primary-400 hover:text-primary-700 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300"
              >
                {ex}
              </button>
            ))}
          </div>
        </div>
      ) : visibleResults.length === 0 ? (
        <div className="py-12 text-center text-sm text-gray-500 dark:text-gray-400">
          No physical releases found for “{query}”. Try removing edition words or paste a direct product URL/ASIN.
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3.5">
          {visibleResults.map((item) => {
            const badge = SOURCE_BADGE[item.source] || SOURCE_BADGE.url;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handlePickCandidate(item)}
                className="group flex flex-col overflow-hidden rounded-lg border border-gray-200 bg-white text-left transition-all hover:border-primary-500 hover:shadow-md dark:border-gray-700 dark:bg-gray-800"
              >
                <div className="relative aspect-[2/3] w-full bg-gray-100 dark:bg-gray-900">
                  <img
                    src={item.thumbnailUrl || item.url}
                    alt={item.title}
                    loading="lazy"
                    onError={() => setFailedImgs((prev) => ({ ...prev, [item.id]: true }))}
                    className="h-full w-full object-contain p-1 transition-transform duration-200 group-hover:scale-[1.03]"
                  />
                  <span
                    className={`absolute top-2 left-2 rounded px-1.5 py-0.5 text-[10px] uppercase tracking-wide shadow-sm ${badge.cls}`}
                  >
                    {badge.label}
                  </span>
                </div>
                <div className="flex flex-1 flex-col justify-between p-2.5 border-t border-gray-100 dark:border-gray-700">
                  <p className="line-clamp-2 text-xs font-medium text-gray-900 dark:text-gray-100">
                    {item.title}
                  </p>
                  {item.subtitle && (
                    <p className="mt-1 truncate text-[11px] text-gray-500 dark:text-gray-400">
                      {item.subtitle}
                    </p>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {onCancel && (
        <div className="pt-2 text-center">
          <button
            type="button"
            onClick={onCancel}
            className="text-sm text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300"
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  );
};

export default PhysicalItemSearchPanel;
