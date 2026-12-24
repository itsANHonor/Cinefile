import React, { useEffect, useRef, useState } from 'react';
import { apiService } from '../services/api.service';
import { useToast } from '../context/ToastContext';
import { ModalShell } from './ui/ModalShell';
import { Button } from './ui/Button';

interface PackageArtBackfillModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCompleted?: () => void;
}

const PackageArtBackfillModal: React.FC<PackageArtBackfillModalProps> = ({
  isOpen,
  onClose,
  onCompleted,
}) => {
  const { toast } = useToast();
  const [jobId, setJobId] = useState<string | null>(null);
  const [status, setStatus] = useState<any>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [bundleUrl, setBundleUrl] = useState('');
  const [bundleResult, setBundleResult] = useState<any>(null);
  const [isFetchingBundle, setIsFetchingBundle] = useState(false);
  const pollRef = useRef<number | null>(null);

  useEffect(() => {
    if (!jobId || !isOpen) return;
    const poll = async () => {
      try {
        const next = await apiService.getBulkArtworkBackfillStatus(jobId);
        setStatus(next);
        if (next.status === 'completed' || next.status === 'failed' || next.status === 'cancelled') {
          if (pollRef.current !== null) {
            window.clearInterval(pollRef.current);
            pollRef.current = null;
          }
          onCompleted?.();
        }
      } catch {
        // ignore transient poll errors
      }
    };
    poll();
    pollRef.current = window.setInterval(poll, 1500);
    return () => {
      if (pollRef.current !== null) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [jobId, isOpen, onCompleted]);

  const handleStart = async () => {
    setIsStarting(true);
    try {
      const res = await apiService.startBulkArtworkBackfill();
      setJobId(res.jobId);
      setStatus({ status: 'running', total: res.total, completed: 0, successful: 0, failed: 0 });
      if (res.total === 0) {
        toast({ message: 'All items already have Back and Spine artwork!', type: 'success' });
      }
    } catch {
      toast({ message: 'Failed to start artwork backfill job.', type: 'error' });
    } finally {
      setIsStarting(false);
    }
  };

  const handleCancel = async () => {
    if (!jobId) return;
    await apiService.cancelBulkArtworkBackfill(jobId);
    toast({ message: 'Cancelling backfill job…', type: 'info' });
  };

  const handlePreviewBundle = async () => {
    if (!bundleUrl.trim()) return;
    setIsFetchingBundle(true);
    setBundleResult(null);
    try {
      const bundle = await apiService.extractReleaseBundle(bundleUrl.trim());
      setBundleResult(bundle);
    } catch (err: any) {
      toast({ message: err?.response?.data?.error || 'Could not extract release bundle.', type: 'error' });
    } finally {
      setIsFetchingBundle(false);
    }
  };

  if (!isOpen) return null;

  const isRunning = status?.status === 'running';
  const pct = status?.total > 0 ? Math.round(((status.completed || 0) / status.total) * 100) : 0;

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      ariaLabelledBy="package-art-backfill-title"
      panelClassName="w-full max-w-2xl"
    >
      <div className="flex max-h-[85vh] flex-col">
        <div className="flex items-start justify-between gap-3 border-b border-subtle px-6 py-4">
          <div>
            <h2 id="package-art-backfill-title" className="text-lg font-semibold text-content">
              Package Art Backfill (Back, Spine & Slipcover)
            </h2>
            <p className="mt-0.5 text-sm text-content-muted">
              Safely fetches missing sides from Blu-ray.com &amp; Amazon. Existing user-saved sides are never overwritten.
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 text-content-muted hover:text-content">
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-6">
          <section className="rounded-lg border border-subtle bg-surface-sunken p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-content">Bulk Auto-Backfill Missing Sides</h3>
                <p className="text-xs text-content-muted">
                  Rate-limited job that prioritizes items with Blu-ray.com links or Amazon ASINs.
                </p>
              </div>
              {isRunning ? (
                <Button size="sm" variant="secondary" onClick={handleCancel}>
                  Cancel Job
                </Button>
              ) : (
                <Button size="sm" isLoading={isStarting} onClick={handleStart}>
                  Start Backfill
                </Button>
              )}
            </div>

            {status && (
              <div className="space-y-2 pt-2">
                <div className="flex justify-between text-xs text-content-muted">
                  <span className="capitalize">
                    {status.status}
                    {status.current ? ` — ${status.current}` : ''}
                  </span>
                  <span>
                    {status.completed || 0} / {status.total || 0} ({pct}%)
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-surface">
                  <div
                    className="h-full rounded-full bg-primary-600 transition-all"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="flex flex-wrap gap-3 text-xs text-content-muted">
                  <span>Updated: <strong className="text-content">{status.meta?.updated ?? status.successful ?? 0}</strong></span>
                  <span>Skipped: <strong className="text-content">{status.meta?.skipped ?? 0}</strong></span>
                  <span>Needs Review: <strong className="text-content">{status.meta?.needsReview?.length ?? 0}</strong></span>
                  <span>Errors: <strong className="text-content">{status.failed ?? 0}</strong></span>
                </div>
                {status.meta?.needsReview?.length > 0 && (
                  <div className="mt-2 max-h-36 overflow-y-auto rounded border border-subtle bg-surface p-2 text-xs">
                    <p className="mb-1 font-semibold text-content">Manual Review Queue</p>
                    {status.meta.needsReview.map((item: any) => (
                      <div key={item.id} className="flex justify-between gap-2 py-0.5 text-content-muted">
                        <span className="truncate text-content">{item.name}</span>
                        <span className="shrink-0">{item.reason}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          <section className="rounded-lg border border-subtle bg-surface p-4 space-y-3">
            <div>
              <h3 className="text-sm font-semibold text-content">Inspect Release Bundle (Preview)</h3>
              <p className="text-xs text-content-muted">
                Paste a Blu-ray.com release URL or Amazon product URL/ASIN to see all available sides and packaging hints.
              </p>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={bundleUrl}
                onChange={(e) => setBundleUrl(e.target.value)}
                placeholder="https://www.blu-ray.com/movies/... or ASIN"
                className="flex-1 rounded-md border border-subtle bg-surface-sunken px-3 py-1.5 text-sm text-content"
              />
              <Button size="sm" variant="secondary" isLoading={isFetchingBundle} onClick={handlePreviewBundle}>
                Fetch Sides
              </Button>
            </div>
            {bundleResult && (
              <div className="space-y-2 pt-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <a
                    href={bundleResult.releaseUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-primary-600 dark:text-primary-400 hover:underline"
                  >
                    {bundleResult.title}
                  </a>
                  {bundleResult.packagingHints?.map((h: string) => (
                    <span key={h} className="rounded-full bg-surface-sunken px-2 py-0.5 text-[10px] font-medium text-content-muted">
                      {h}
                    </span>
                  ))}
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                  {bundleResult.images.map((img: any) => (
                    <div key={img.url} className="rounded border border-subtle bg-surface-sunken p-1.5 text-center">
                      <img src={img.thumbnailUrl} alt={img.suggestedLabel} className="mx-auto h-24 w-auto object-contain rounded" />
                      <p className="mt-1 text-[11px] font-medium text-content">{img.suggestedLabel}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>

        <div className="flex justify-end border-t border-subtle px-6 py-3">
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </ModalShell>
  );
};

export default PackageArtBackfillModal;
