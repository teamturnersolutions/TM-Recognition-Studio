import { useCallback, useEffect, useState } from 'react';
import { appConfig } from '../../config/appConfig';
import { fetchAllDcPublicationStatuses } from '../../publication/publicationApiClient';
import type { DcPublicationStatusRecord } from '../../types/publication';

export function PublicationManagerView() {
  const [records, setRecords] = useState<DcPublicationStatusRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [copiedDc, setCopiedDc] = useState<string | null>(null);

  const refreshStatuses = useCallback(async () => {
    setLoading(true);
    try {
      const results = await fetchAllDcPublicationStatuses();
      setRecords(results);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshStatuses();
  }, [refreshStatuses]);

  const handleCopy = async (dcId: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedDc(dcId);
      window.setTimeout(() => setCopiedDc(null), 2000);
    } catch {
      // Clipboard may be restricted in some environments
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-white">
              Publication Manager &amp; Digital Signage Status
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Operational overview of live signage feeds across Distribution Centers. Each display
              polls every {appConfig.refreshIntervalHours}{' '}
              {appConfig.refreshIntervalHours === 1 ? 'hour' : 'hours'} and rotates slides every{' '}
              {Math.round(appConfig.defaultSlideDurationMs / 1000)} seconds.
            </p>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => void refreshStatuses()}
            className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-700 hover:text-white disabled:opacity-50"
          >
            {loading ? 'Refreshing…' : 'Refresh Status'}
          </button>
        </div>
      </section>

      <div className="grid gap-5 md:grid-cols-3">
        {records.map((rec) => {
          const ptr = rec.activePointer;
          return (
            <article
              key={rec.dcId}
              aria-label={`DC ${rec.dcId} publication status`}
              className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-md"
            >
              <div>
                <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3.5">
                  <h3 className="text-base font-extrabold tracking-tight text-white">
                    {rec.label}
                  </h3>

                  {rec.status === 'active' && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-950/75 px-2.5 py-1 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-700/60">
                      <span className="h-2 w-2 rounded-full bg-emerald-400" />
                      Published
                    </span>
                  )}

                  {rec.status === 'empty' && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-300 ring-1 ring-slate-700">
                      <span className="h-2 w-2 rounded-full bg-slate-500" />
                      No Publication
                    </span>
                  )}

                  {rec.status === 'error' && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-950/75 px-2.5 py-1 text-xs font-medium text-amber-300 ring-1 ring-amber-700/60">
                      <span className="h-2 w-2 rounded-full bg-amber-400" />
                      Unavailable
                    </span>
                  )}
                </div>

                {rec.status === 'active' && ptr ? (
                  <dl className="mt-4 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-slate-400">Active Publication</dt>
                      <dd className="font-mono font-bold text-emerald-300">
                        {ptr.publicationId.toUpperCase()}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-slate-400">Recognition Period</dt>
                      <dd className="font-semibold text-slate-100">
                        {ptr.recognitionPeriod ?? '—'}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-slate-400">Slides</dt>
                      <dd className="font-semibold text-slate-100">{ptr.slideCount}</dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-slate-400">Template</dt>
                      <dd className="truncate text-right text-slate-300" title={ptr.templateName}>
                        {ptr.templateName}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-slate-400">Published</dt>
                      <dd className="text-slate-300">
                        {new Date(ptr.publishedAt).toLocaleString()}
                      </dd>
                    </div>
                  </dl>
                ) : rec.status === 'empty' ? (
                  <div className="my-6 rounded-xl border border-dashed border-slate-800 bg-slate-950/60 p-4 text-center">
                    <p className="text-xs font-medium text-slate-300">
                      No active publication for {rec.label}.
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500">
                      Compose slides in the Recognition Builder and click Publish Slides to activate
                      this signage feed.
                    </p>
                  </div>
                ) : (
                  <div className="my-6 rounded-xl border border-amber-900/50 bg-amber-950/30 p-4">
                    <p className="text-xs font-medium text-amber-200">
                      Could not retrieve live status.
                    </p>
                    <p className="mt-1 text-[11px] text-amber-300/80">
                      {rec.errorMessage ?? 'Check storage or API configuration.'}
                    </p>
                  </div>
                )}
              </div>

              <div className="mt-5 border-t border-slate-800 pt-3.5">
                <div className="mb-1.5 text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
                  Public Signage URL
                </div>
                <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-2">
                  <a
                    href={`/${rec.dcId}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="truncate font-mono text-xs text-sky-300 hover:underline"
                  >
                    {rec.signageUrl}
                  </a>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleCopy(rec.dcId, rec.signageUrl)}
                      className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-200 transition hover:bg-slate-700"
                    >
                      {copiedDc === rec.dcId ? 'Copied' : 'Copy'}
                    </button>
                    <a
                      href={`/${rec.dcId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded border border-sky-500/40 bg-sky-950/60 px-2 py-1 text-[11px] font-semibold text-sky-200 transition hover:bg-sky-900/70"
                    >
                      Open
                    </a>
                  </div>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
