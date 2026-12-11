import { useEffect, useMemo, useRef, useState } from 'react';
import { appConfig, buildPublicSignageUrl } from '../../config/appConfig';
import { buildSlideList } from '../../engine/slideRenderer';
import { publishPreparedPackage } from '../../publication/publicationApiClient';
import { preparePublicationPackage } from '../../publication/publicationPackager';
import {
  getInMemoryPublisherPasscode,
  setInMemoryPublisherPasscode,
} from '../../publication/publisherAuth';
import type { FinalizePublicationResponse } from '../../types/publication';
import type { NormalizedRecognitionData } from '../../types/recognition';
import type { LoadedTemplatePackage } from '../../types/template';

interface PublishModalProps {
  open: boolean;
  data: NormalizedRecognitionData;
  activeTemplate: LoadedTemplatePackage;
  onClose: () => void;
  onPublished?: (receipt: FinalizePublicationResponse) => void;
}

type ModalStage = 'select' | 'confirm' | 'publishing' | 'success';

export function PublishModal({
  open,
  data,
  activeTemplate,
  onClose,
  onPublished,
}: PublishModalProps) {
  const allowedDcs = appConfig.allowedDcs;
  const [selectedDc, setSelectedDc] = useState<string>(allowedDcs[0] ?? '546');
  const [passcode, setPasscode] = useState<string>(() => getInMemoryPublisherPasscode());
  const [stage, setStage] = useState<ModalStage>('select');
  const [progressText, setProgressText] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<FinalizePublicationResponse | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Stable attempt token across retries of the same dialog open for strict idempotency
  const attemptTokenRef = useRef<string>('');

  const slideCount = useMemo(
    () => buildSlideList(data, activeTemplate.manifest).length,
    [data, activeTemplate.manifest],
  );

  useEffect(() => {
    if (open) {
      setStage('select');
      setErrorMessage(null);
      setReceipt(null);
      setProgressText('');
      setCopiedUrl(false);
      setPasscode(getInMemoryPublisherPasscode());
      attemptTokenRef.current = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    }
  }, [open]);

  if (!open) {
    return null;
  }

  const signageUrl = buildPublicSignageUrl(selectedDc);
  const isPublishing = stage === 'publishing';

  const handleProceedToConfirm = () => {
    if (!passcode.trim()) {
      setErrorMessage('Enter the publisher passcode before continuing.');
      return;
    }
    setErrorMessage(null);
    setStage('confirm');
  };

  const handleConfirmPublish = async () => {
    if (isPublishing) {
      return;
    }
    setErrorMessage(null);
    setStage('publishing');
    setProgressText(`Rendering ${slideCount} ${slideCount === 1 ? 'slide' : 'slides'} at 1920 × 1080…`);

    try {
      const prepared = await preparePublicationPackage(data, activeTemplate, selectedDc, {
        attemptToken: attemptTokenRef.current,
        onSlideRendered: (done, total) => {
          setProgressText(`Rendered slide ${done} of ${total}…`);
        },
      });

      const finalized = await publishPreparedPackage(prepared, {
        passcode: passcode.trim(),
        onProgress: (update) => {
          setProgressText(update.message);
        },
      });

      setInMemoryPublisherPasscode(passcode.trim());
      setReceipt(finalized);
      setStage('success');
      onPublished?.(finalized);
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Publication failed. Existing active signage content was not modified.',
      );
      setStage('confirm');
    }
  };

  const handleCopySignageUrl = async (urlToCopy: string) => {
    try {
      await navigator.clipboard.writeText(urlToCopy);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // Clipboard API may not be permitted in all contexts
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="publish-modal-title"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-700 bg-slate-900 p-6 text-slate-100 shadow-2xl">
        {/* STAGE 1: Destination Selection & Passcode */}
        {stage === 'select' && (
          <>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="publish-modal-title" className="text-lg font-bold text-white">
                  Publish Slides to Digital Signage
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  Choose the target Distribution Center signage display for this presentation.
                </p>
              </div>
              <span className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs font-semibold text-slate-300">
                {slideCount} {slideCount === 1 ? 'Slide' : 'Slides'}
              </span>
            </div>

            <fieldset className="mt-5">
              <legend className="mb-2 text-xs font-semibold tracking-wide text-slate-300 uppercase">
                Select Destination DC
              </legend>
              <div className="grid gap-2.5 sm:grid-cols-3">
                {allowedDcs.map((dc) => {
                  const active = selectedDc === dc;
                  return (
                    <button
                      key={dc}
                      type="button"
                      onClick={() => setSelectedDc(dc)}
                      aria-pressed={active}
                      className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition ${
                        active
                          ? 'border-[#e02424] bg-red-950/45 ring-2 ring-[#b90404]/45'
                          : 'border-slate-700 bg-slate-950/80 hover:border-slate-500'
                      }`}
                    >
                      <span className="text-sm font-extrabold text-white">DC {dc}</span>
                      <span className="mt-1 truncate text-[11px] text-slate-400">/{dc}</span>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <div className="mt-4">
              <label
                htmlFor="publisher-passcode"
                className="mb-1 block text-xs font-semibold text-slate-200"
              >
                Publisher Passcode <span className="text-red-400">*</span>
              </label>
              <input
                id="publisher-passcode"
                type="password"
                autoComplete="off"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleProceedToConfirm();
                  }
                }}
                placeholder="Enter authorized publisher passcode"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/25"
              />
            </div>

            {errorMessage && (
              <p
                role="alert"
                className="mt-3 rounded-lg border border-red-800/70 bg-red-950/60 px-3 py-2 text-xs text-red-200"
              >
                {errorMessage}
              </p>
            )}

            <div className="mt-6 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-200 transition hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleProceedToConfirm}
                className="rounded-lg bg-[#b90404] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#d11313]"
              >
                Review Publication &rarr;
              </button>
            </div>
          </>
        )}

        {/* STAGE 2: Explicit Confirmation */}
        {stage === 'confirm' && (
          <>
            <h2 id="publish-modal-title" className="text-lg font-bold text-white">
              Confirm Publication to DC {selectedDc}
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Please verify the publication details below before updating the live signage feed.
            </p>

            <dl className="mt-4 space-y-2.5 rounded-xl border border-slate-700/80 bg-slate-950 p-4 text-xs">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-400">Destination</dt>
                <dd className="font-bold text-white">DC {selectedDc}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-400">Slides to Publish</dt>
                <dd className="font-semibold text-slate-100">
                  {slideCount} {slideCount === 1 ? 'slide' : 'slides'} (1920 &times; 1080)
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-400">Recognition Period</dt>
                <dd className="font-semibold text-slate-100">
                  {data.recognitionPeriod ?? 'Not specified'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-400">Public Signage Endpoint</dt>
                <dd className="truncate font-mono text-[11px] text-sky-300">{signageUrl}</dd>
              </div>
            </dl>

            <div className="mt-3 rounded-xl border border-amber-700/60 bg-amber-950/45 px-3.5 py-2.5 text-xs text-amber-200">
              <strong>Replacement Notice:</strong> Confirming will replace the currently active
              publication for <strong>DC {selectedDc}</strong> once all slides finish uploading and
              validating. Other DCs will not be affected, and previous publications remain archived.
            </div>

            {errorMessage && (
              <p
                role="alert"
                className="mt-3 rounded-lg border border-red-800/70 bg-red-950/60 px-3 py-2 text-xs text-red-200"
              >
                {errorMessage}
              </p>
            )}

            <div className="mt-6 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  setErrorMessage(null);
                  setStage('select');
                }}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-700"
              >
                &larr; Back
              </button>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-200 transition hover:bg-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmPublish()}
                  className="rounded-lg bg-[#b90404] px-5 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-[#d11313]"
                >
                  Confirm &amp; Publish
                </button>
              </div>
            </div>
          </>
        )}

        {/* STAGE 3: Publishing Progress */}
        {stage === 'publishing' && (
          <div className="py-6 text-center">
            <div
              aria-hidden="true"
              className="mx-auto mb-4 h-10 w-10 animate-spin rounded-full border-4 border-slate-700 border-t-[#e02424]"
            />
            <h2 id="publish-modal-title" className="text-base font-bold text-white">
              Publishing to DC {selectedDc}…
            </h2>
            <p role="status" className="mt-2 text-xs text-slate-300">
              {progressText}
            </p>
            <p className="mt-4 text-[11px] text-slate-500">
              Please keep this window open until finalization completes.
            </p>
          </div>
        )}

        {/* STAGE 4: Verified Server-Finalized Receipt */}
        {stage === 'success' && receipt && (
          <>
            <div className="flex items-center gap-3">
              <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 text-lg font-bold text-emerald-300 ring-1 ring-emerald-500/40">
                &#10003;
              </span>
              <div>
                <h2 id="publish-modal-title" className="text-lg font-bold text-white">
                  Successfully Published!
                </h2>
                <p className="text-xs text-emerald-300">
                  Active signage pointer finalized and verified.
                </p>
              </div>
            </div>

            <dl className="mt-4 space-y-2 rounded-xl border border-emerald-800/50 bg-slate-950 p-4 text-xs">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-400">Destination</dt>
                <dd className="font-bold text-white">DC {receipt.dcId}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-400">Publication</dt>
                <dd className="font-mono font-bold text-emerald-300">
                  {receipt.publicationId.toUpperCase()}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-400">Slides</dt>
                <dd className="font-semibold text-slate-100">{receipt.slideCount}</dd>
              </div>
              {receipt.recognitionPeriod && (
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-400">Recognition Period</dt>
                  <dd className="font-semibold text-slate-100">{receipt.recognitionPeriod}</dd>
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-400">Published At</dt>
                <dd className="text-slate-200">
                  {new Date(receipt.publishedAt).toLocaleString()}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-400">Status</dt>
                <dd className="font-semibold text-emerald-300">Published</dd>
              </div>
            </dl>

            <div className="mt-4 rounded-xl border border-slate-700 bg-slate-950 p-3">
              <div className="mb-1 text-[11px] font-semibold text-slate-400 uppercase">
                Public Signage URL
              </div>
              <div className="flex items-center justify-between gap-2">
                <a
                  href={buildPublicSignageUrl(receipt.dcId)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="truncate font-mono text-xs text-sky-300 underline hover:text-sky-200"
                >
                  {buildPublicSignageUrl(receipt.dcId)}
                </a>
                <button
                  type="button"
                  onClick={() => void handleCopySignageUrl(buildPublicSignageUrl(receipt.dcId))}
                  className="shrink-0 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
                >
                  {copiedUrl ? 'Copied!' : 'Copy URL'}
                </button>
              </div>
            </div>

            <div className="mt-6 flex items-center justify-end">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg bg-slate-800 px-5 py-2 text-sm font-semibold text-white ring-1 ring-slate-600 transition hover:bg-slate-700"
              >
                Done
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
