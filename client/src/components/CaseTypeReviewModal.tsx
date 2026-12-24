import React, { useEffect, useMemo, useState } from 'react';
import { PhysicalItem } from '../types';
import { apiService } from '../services/api.service';
import { useToast } from '../context/ToastContext';
import { resetFacetsCache } from '../hooks/useFacets';
import {
  CASE_PRESETS,
  CASE_PRESET_CATEGORIES,
  CaseType,
  recommendCaseType,
} from '../lib/casePresets';
import { ModalShell } from './ui/ModalShell';
import { Button } from './ui/Button';

interface CaseTypeReviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirmed?: () => void;
}

interface ReviewDraft {
  caseType: CaseType;
  hasSlipcover: boolean;
  reasons: string[];
  redundantTags: string[];
  selected: boolean;
}

const CaseTypeReviewModal: React.FC<CaseTypeReviewModalProps> = ({
  isOpen,
  onClose,
  onConfirmed,
}) => {
  const { toast } = useToast();
  const [items, setItems] = useState<PhysicalItem[]>([]);
  const [drafts, setDrafts] = useState<Record<number, ReviewDraft>>({});
  const [stripRedundantTags, setStripRedundantTags] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const loadUnconfirmed = async () => {
    setIsLoading(true);
    try {
      const response = await apiService.getPhysicalItems({
        case_type_status: 'unconfirmed',
        limit: 500,
        page: 1,
      } as any);
      const loaded = response.items || [];
      setItems(loaded);
      const nextDrafts: Record<number, ReviewDraft> = {};
      for (const item of loaded) {
        const rec = recommendCaseType({
          physical_format: item.physical_format,
          edition_notes: item.edition_notes,
          thickness_units: item.thickness_units,
          width_mm: item.width_mm,
          height_mm: item.height_mm,
          depth_mm: item.depth_mm,
          custom_images: item.custom_images,
          media_count: item.media?.length || 1,
        });
        nextDrafts[item.id] = {
          caseType: rec.caseType,
          hasSlipcover: rec.hasSlipcover,
          reasons: rec.reasons,
          redundantTags: rec.redundantTags,
          selected: true,
        };
      }
      setDrafts(nextDrafts);
    } catch (err) {
      console.error('Failed to load unconfirmed case types:', err);
      toast({ message: 'Failed to load items needing case-type review.', type: 'error' });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      loadUnconfirmed();
    }
  }, [isOpen]);

  const grouped = useMemo(() => {
    const groups = new Map<CaseType, PhysicalItem[]>();
    for (const item of items) {
      const key = drafts[item.id]?.caseType || 'bluray_keep';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(item);
    }
    return Array.from(groups.entries()).sort((a, b) => b[1].length - a[1].length);
  }, [items, drafts]);

  const totalRedundantTagItems = useMemo(
    () => items.filter((item) => (drafts[item.id]?.redundantTags.length || 0) > 0).length,
    [items, drafts]
  );

  const confirmBatch = async (batchItems: PhysicalItem[]) => {
    if (batchItems.length === 0) return;
    setIsSaving(true);
    try {
      const payload = batchItems.map((item) => {
        const draft = drafts[item.id];
        return {
          id: item.id,
          case_type: draft.caseType,
          has_slipcover: CASE_PRESETS[draft.caseType].supportsSlipcover
            ? draft.hasSlipcover
            : false,
          strip_redundant_tags: stripRedundantTags,
        };
      });
      const result = await apiService.bulkConfirmCaseTypes(payload);
      resetFacetsCache();
      toast({
        message: `Confirmed ${result.updatedCount} case ${result.updatedCount === 1 ? 'type' : 'types'}.`,
        type: 'success',
      });
      const confirmedSet = new Set(result.updatedIds);
      setItems((prev) => prev.filter((item) => !confirmedSet.has(item.id)));
      onConfirmed?.();
    } catch (err) {
      console.error('Failed to confirm case types:', err);
      toast({ message: 'Failed to save confirmed case types.', type: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      ariaLabelledBy="case-type-review-title"
      panelClassName="w-full max-w-3xl"
    >
      <div className="flex max-h-[85vh] flex-col">
        <div className="flex items-start justify-between gap-4 border-b border-subtle px-6 py-4">
          <div>
            <h2 id="case-type-review-title" className="text-lg font-semibold text-content">
              Review Recommended Case Types
            </h2>
            <p className="mt-0.5 text-sm text-content-muted">
              Confirm or override inferred packaging types. Existing edition tags are never removed unless you opt in below.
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

        {totalRedundantTagItems > 0 && (
          <div className="border-b border-subtle bg-surface-sunken px-6 py-3">
            <label className="flex items-start gap-2.5 text-xs text-content cursor-pointer">
              <input
                type="checkbox"
                checked={stripRedundantTags}
                onChange={(e) => setStripRedundantTags(e.target.checked)}
                className="mt-0.5 rounded border-gray-300 text-primary-600 focus:ring-primary-500"
              />
              <span>
                Also remove exact pure-packaging tags (<strong>Steelbook</strong>, <strong>Slipcover</strong>,{' '}
                <strong>Digipack</strong>, <strong>Box Set</strong>) from {totalRedundantTagItems}{' '}
                {totalRedundantTagItems === 1 ? 'item' : 'items'} upon confirmation. Boutique labels and compound tags
                (e.g. <em>Criterion Collection</em>, <em>Best Buy Steelbook</em>) are always preserved.
              </span>
            </label>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-5">
          {isLoading ? (
            <p className="py-12 text-center text-sm text-content-muted">Loading unconfirmed items…</p>
          ) : items.length === 0 ? (
            <div className="py-12 text-center">
              <p className="text-sm font-medium text-content">Every physical item has a confirmed Case Type.</p>
              <p className="mt-1 text-xs text-content-muted">Nothing left to review.</p>
            </div>
          ) : (
            grouped.map(([caseType, groupItems]) => {
              const preset = CASE_PRESETS[caseType];
              return (
                <section
                  key={caseType}
                  className="rounded-lg border border-subtle bg-surface overflow-hidden"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-subtle bg-surface-sunken px-4 py-2.5">
                    <div>
                      <h3 className="text-sm font-semibold text-content">
                        {preset.label}{' '}
                        <span className="ml-1 text-xs font-normal text-content-muted">
                          ({groupItems.length} {groupItems.length === 1 ? 'item' : 'items'})
                        </span>
                      </h3>
                    </div>
                    <Button
                      size="sm"
                      disabled={isSaving}
                      onClick={() => confirmBatch(groupItems)}
                    >
                      Confirm Group ({groupItems.length})
                    </Button>
                  </div>
                  <div className="divide-y divide-subtle">
                    {groupItems.map((item) => {
                      const draft = drafts[item.id];
                      if (!draft) return null;
                      return (
                        <div
                          key={item.id}
                          className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm"
                        >
                          <div className="min-w-[180px] flex-1">
                            <div className="font-medium text-content">{item.name}</div>
                            <div className="text-xs text-content-muted">
                              {draft.reasons.join(' · ')}
                              {draft.redundantTags.length > 0 && (
                                <span className="ml-1.5 text-amber-600 dark:text-amber-400">
                                  · Tags: {draft.redundantTags.join(', ')}
                                </span>
                              )}
                            </div>
                          </div>
                          <select
                            aria-label={`Case type for ${item.name}`}
                            value={draft.caseType}
                            onChange={(e) => {
                              const nextType = e.target.value as CaseType;
                              setDrafts((prev) => ({
                                ...prev,
                                [item.id]: {
                                  ...prev[item.id],
                                  caseType: nextType,
                                  hasSlipcover: CASE_PRESETS[nextType].supportsSlipcover
                                    ? prev[item.id].hasSlipcover
                                    : false,
                                },
                              }));
                            }}
                            className="rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 px-2 py-1 text-xs text-gray-900 dark:text-gray-100"
                          >
                            {CASE_PRESET_CATEGORIES.map((cat) => (
                              <optgroup key={cat.key} label={cat.label}>
                                {Object.values(CASE_PRESETS)
                                  .filter((p) => p.category === cat.key)
                                  .map((p) => (
                                    <option key={p.key} value={p.key}>
                                      {p.shortLabel}
                                    </option>
                                  ))}
                              </optgroup>
                            ))}
                          </select>
                          {CASE_PRESETS[draft.caseType].supportsSlipcover && (
                            <label className="inline-flex items-center gap-1.5 text-xs text-content-muted cursor-pointer">
                              <input
                                type="checkbox"
                                checked={draft.hasSlipcover}
                                onChange={(e) =>
                                  setDrafts((prev) => ({
                                    ...prev,
                                    [item.id]: {
                                      ...prev[item.id],
                                      hasSlipcover: e.target.checked,
                                    },
                                  }))
                                }
                                className="rounded border-gray-300 text-primary-600"
                              />
                              Slipcover
                            </label>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-subtle px-6 py-3.5">
          <span className="text-xs text-content-muted">
            {items.length} unconfirmed {items.length === 1 ? 'item' : 'items'}
          </span>
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
            {items.length > 0 && (
              <Button disabled={isSaving} onClick={() => confirmBatch(items)}>
                Confirm All ({items.length})
              </Button>
            )}
          </div>
        </div>
      </div>
    </ModalShell>
  );
};

export default CaseTypeReviewModal;
