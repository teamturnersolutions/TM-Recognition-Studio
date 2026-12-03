import { useRef, useState, type ChangeEvent } from 'react';
import { triggerBlobDownload } from '../export/pngExporter';
import { buildSampleRecognitionJson } from '../import/jsonImporter';
import type { RecognitionSessionController } from '../state/useRecognitionSession';
import { CHAR_LIMITS, MIN_NOMINEE_COUNT } from '../types/recognition';
import type { LoadedTemplatePackage } from '../types/template';
import { NomineeCard } from './NomineeCard';

interface BuilderViewProps {
  session: RecognitionSessionController;
  templates: LoadedTemplatePackage[];
  activeTemplate: LoadedTemplatePackage;
  onTemplateChange: (templateId: string) => void;
}

export function BuilderView({
  session,
  templates,
  activeTemplate,
  onTemplateChange,
}: BuilderViewProps) {
  const {
    state,
    showValidation,
    validation,
    photoErrors,
    nomineeUrlDrafts,
    constraints,
    setRecognitionPeriod,
    setCardCount,
    setIncludeWinnerSlide,
    setNomineeField,
    setNomineePhoto,
    setNomineePhotoError,
    setNomineeUrlDraft,
    setWinnerIndex,
    setWinnerCategory,
    setWinnerSummary,
    importFromJsonText,
    attemptPreview,
  } = session;

  const jsonInputRef = useRef<HTMLInputElement | null>(null);
  const [importingJson, setImportingJson] = useState(false);
  const [importFeedback, setImportFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
    warnings?: string[];
  } | null>(null);

  const fieldError = (key: string): string | undefined =>
    showValidation ? validation.fieldErrors[key] : undefined;

  const selectedWinner =
    state.winnerIndex !== null ? state.nominees[state.winnerIndex] ?? null : null;

  const periodRemaining = CHAR_LIMITS.recognitionPeriod - state.recognitionPeriod.length;
  const categoryRemaining = CHAR_LIMITS.category - state.winnerCategory.length;
  const summaryRemaining = CHAR_LIMITS.summary - state.winnerSummary.length;

  const isCardDeck = constraints.layoutMode === 'card-deck';
  const totalSlidesCount =
    (isCardDeck ? state.nominees.length : 1) + (state.includeWinnerSlide ? 1 : 0);

  const handleJsonUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }

    setImportingJson(true);
    setImportFeedback(null);
    try {
      const text = await file.text();
      const summary = await importFromJsonText(
        text,
        templates.map((t) => t.manifest.id),
      );

      const photoDetail =
        summary.photoUrlsRequested > 0
          ? ` Loaded ${summary.photoUrlsLoaded}/${summary.photoUrlsRequested} photo URL(s).`
          : '';

      setImportFeedback({
        type: 'success',
        message: `Populated form from "${file.name}" (${summary.populatedNominees} team member${summary.populatedNominees === 1 ? '' : 's'}).${photoDetail} Review fields below before previewing slides.`,
        warnings: summary.warnings,
      });
    } catch (error) {
      setImportFeedback({
        type: 'error',
        message: error instanceof Error ? error.message : 'Unable to import JSON file.',
      });
    } finally {
      setImportingJson(false);
    }
  };

  const handleDownloadSampleJson = () => {
    const blob = new Blob([buildSampleRecognitionJson(constraints.layoutMode)], {
      type: 'application/json',
    });
    triggerBlobDownload(
      blob,
      isCardDeck ? 'tm-spotlight-cards-sample.json' : 'tm-spotlight-grid-sample.json',
    );
  };

  return (
    <div className="space-y-8">
      {/* SECTION 01: Presentation Setup, Card Count, Optional Winner & JSON Import */}
      <section
        aria-labelledby="setup-heading"
        className="rounded-2xl border border-sky-500/25 border-l-4 border-l-sky-500 bg-[#0d1726] p-5 shadow-md sm:p-6"
      >
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3 border-b border-slate-800/90 pb-4">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-sky-500/15 text-xs font-bold text-sky-300 ring-1 ring-sky-500/35">
              01
            </span>
            <div>
              <h2 id="setup-heading" className="text-base font-bold text-white">
                Presentation Setup &amp; Quick Import
              </h2>
              <p className="text-xs text-slate-400">
                Choose the slide template, enter the recognition date, set how many cards you need,
                and choose whether to include a Monthly Winner slide.
              </p>
            </div>
          </div>

          <span className="rounded-full border border-sky-500/30 bg-sky-950/60 px-3 py-1 text-xs font-medium text-sky-200">
            {totalSlidesCount} {totalSlidesCount === 1 ? 'Slide' : 'Slides'} &middot;{' '}
            {activeTemplate.manifest.canvas.width} &times; {activeTemplate.manifest.canvas.height}
          </span>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label
              htmlFor="template-select"
              className="mb-1 block text-xs font-semibold text-slate-200"
            >
              Active Template
            </label>
            <select
              id="template-select"
              value={state.selectedTemplateId}
              onChange={(e) => onTemplateChange(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/25"
            >
              {templates.map((tpl) => (
                <option key={tpl.manifest.id} value={tpl.manifest.id}>
                  {tpl.manifest.name} (v{tpl.manifest.version})
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs text-slate-400">
              {activeTemplate.manifest.description ?? 'Read-only versioned presentation template.'}
            </p>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label
                htmlFor="recognition-period"
                className="text-xs font-semibold text-slate-200"
              >
                Recognition Date / Period{' '}
                <span className="font-normal text-slate-400">(Optional)</span>
              </label>
              <span className="text-[11px] text-slate-400 tabular-nums">
                {periodRemaining} left
              </span>
            </div>
            <input
              id="recognition-period"
              type="text"
              maxLength={CHAR_LIMITS.recognitionPeriod}
              value={state.recognitionPeriod}
              onChange={(e) => setRecognitionPeriod(e.target.value)}
              placeholder="e.g., Week of Nov 18, 2026 or November 2026"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/25"
            />
            <p className="mt-1 text-xs text-slate-400">
              {isCardDeck
                ? 'Shown on each Spotlight card header badge and included in exported filenames.'
                : 'Used for session labeling and exported filenames.'}
            </p>
          </div>
        </div>

        {/* Deck Configuration Row: Number of Cards + Optional Winner Slide */}
        <div className="mt-4 grid gap-4 rounded-xl border border-slate-800 bg-slate-950/60 p-4 md:grid-cols-2">
          <div>
            <label
              htmlFor="card-count-select"
              className="mb-1 block text-xs font-semibold text-slate-200"
            >
              {isCardDeck ? 'Number of Team Member Cards' : 'Team Members in Grid'}
            </label>

            {isCardDeck ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Decrease card count"
                  disabled={state.nominees.length <= MIN_NOMINEE_COUNT}
                  onClick={() => setCardCount(state.nominees.length - 1)}
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-base font-bold text-slate-200 transition hover:bg-slate-800 disabled:opacity-40"
                >
                  &minus;
                </button>
                <select
                  id="card-count-select"
                  value={state.nominees.length}
                  onChange={(e) => setCardCount(Number(e.target.value))}
                  className="h-9 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 text-sm font-semibold text-white focus:border-sky-500 focus:outline-none"
                >
                  {Array.from({ length: constraints.maxNominees }, (_, i) => i + 1).map((num) => (
                    <option key={num} value={num}>
                      {num} {num === 1 ? 'Card (1 slide)' : `Cards (${num} slides)`}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  aria-label="Increase card count"
                  disabled={state.nominees.length >= constraints.maxNominees}
                  onClick={() => setCardCount(state.nominees.length + 1)}
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-base font-bold text-slate-200 transition hover:bg-slate-800 disabled:opacity-40"
                >
                  +
                </button>
              </div>
            ) : (
              <div
                id="card-count-select"
                className="flex h-9 items-center rounded-lg border border-slate-800 bg-slate-900/70 px-3 text-xs text-slate-300"
              >
                Fixed at 6 nominees (3 &times; 2 grid template)
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-900/70 px-3.5 py-2.5">
            <div>
              <div className="text-xs font-semibold text-slate-100">
                Include Monthly Winner Slide
              </div>
              <p className="text-[11px] text-slate-400">
                {state.includeWinnerSlide
                  ? 'Generates an extra celebratory winner slide with banner & balloons.'
                  : 'Optional — skipped when only weekly recognition cards are needed.'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={state.includeWinnerSlide}
              onClick={() => setIncludeWinnerSlide(!state.includeWinnerSlide)}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition ${
                state.includeWinnerSlide ? 'bg-[#b90404]' : 'bg-slate-700'
              }`}
            >
              <span className="sr-only">Include Monthly Winner Slide</span>
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white transition ${
                  state.includeWinnerSlide ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        </div>

        {/* JSON Auto-Populate Bar */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-500/20 bg-slate-950/75 px-4 py-3">
          <div>
            <p className="text-xs font-semibold text-sky-200">Auto-Populate from JSON</p>
            <p className="text-[11px] text-slate-400">
              Upload a recognition JSON file to fill team member cards, photo URLs, and optional
              winner fields directly into the form for review.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={jsonInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleJsonUpload}
              className="hidden"
              aria-label="Import recognition JSON file"
            />
            <button
              type="button"
              onClick={handleDownloadSampleJson}
              className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-500 hover:bg-slate-800 hover:text-white"
            >
              Sample JSON
            </button>
            <button
              type="button"
              disabled={importingJson}
              onClick={() => jsonInputRef.current?.click()}
              className="rounded-lg border border-sky-500/50 bg-sky-600/20 px-3.5 py-1.5 text-xs font-semibold text-sky-200 transition hover:bg-sky-600/35 hover:text-white disabled:opacity-50"
            >
              {importingJson ? 'Importing…' : 'Import JSON File'}
            </button>
          </div>
        </div>

        {importFeedback && (
          <div
            role={importFeedback.type === 'error' ? 'alert' : 'status'}
            className={`mt-3 rounded-lg border px-3.5 py-2.5 text-xs ${
              importFeedback.type === 'error'
                ? 'border-red-800/70 bg-red-950/60 text-red-200'
                : 'border-emerald-700/60 bg-emerald-950/50 text-emerald-200'
            }`}
          >
            <p className="font-medium">{importFeedback.message}</p>
            {importFeedback.warnings && importFeedback.warnings.length > 0 && (
              <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-amber-200">
                {importFeedback.warnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* SECTION 02: Dynamic Team Member Cards */}
      <section
        aria-labelledby="nominees-heading"
        className="rounded-2xl border border-amber-500/25 border-l-4 border-l-amber-500 bg-[#141310] p-5 shadow-md sm:p-6"
      >
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3 border-b border-slate-800/90 pb-4">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-xs font-bold text-amber-300 ring-1 ring-amber-500/35">
              02
            </span>
            <div>
              <h2 id="nominees-heading" className="text-base font-bold text-white">
                {isCardDeck
                  ? `Spotlight Cards (${state.nominees.length} ${state.nominees.length === 1 ? 'Slide' : 'Slides'})`
                  : 'Slide 1 — Six Team Member Nominees'}
              </h2>
              <p className="text-xs text-slate-400">
                {isCardDeck
                  ? 'Each entry generates its own 16:9 BJ’s Recognition Spotlight card slide.'
                  : 'Enter all six nominees, upload photos or paste image URLs for live preview.'}
              </p>
            </div>
          </div>

          {state.includeWinnerSlide && fieldError('winnerIndex') && (
            <span
              role="alert"
              className="rounded-md border border-red-800/70 bg-red-950/60 px-3 py-1 text-xs font-semibold text-red-200"
            >
              {fieldError('winnerIndex')}
            </span>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {state.nominees.map((nominee, idx) => (
            <NomineeCard
              key={nominee.id}
              index={idx}
              nominee={nominee}
              urlDraft={nomineeUrlDrafts[idx] ?? ''}
              layoutMode={constraints.layoutMode}
              includeWinnerSlide={state.includeWinnerSlide}
              isWinner={state.winnerIndex === idx}
              nameError={fieldError(`nominee.${idx}.name`)}
              locationError={fieldError(`nominee.${idx}.location`)}
              recognizedForError={fieldError(`nominee.${idx}.recognizedFor`)}
              storyError={fieldError(`nominee.${idx}.story`)}
              photoError={photoErrors[idx]}
              onFieldChange={(field, val) => setNomineeField(idx, field, val)}
              onPhotoChange={(photo) => setNomineePhoto(idx, photo)}
              onPhotoError={(err) => setNomineePhotoError(idx, err)}
              onUrlDraftChange={(val) => setNomineeUrlDraft(idx, val)}
              onSelectWinner={() => setWinnerIndex(idx)}
            />
          ))}
        </div>
      </section>

      {/* SECTION 03: Optional Monthly Winner Details */}
      <section
        aria-labelledby="winner-heading"
        className={`rounded-2xl border border-l-4 p-5 shadow-md transition sm:p-6 ${
          state.includeWinnerSlide
            ? 'border-red-900/55 border-l-[#d61f1f] bg-[#180d11]'
            : 'border-slate-800 border-l-slate-600 bg-slate-900/60 opacity-80'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <span
              className={`mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold ring-1 ${
                state.includeWinnerSlide
                  ? 'bg-[#b90404]/25 text-red-300 ring-red-500/40'
                  : 'bg-slate-800 text-slate-400 ring-slate-700'
              }`}
            >
              03
            </span>
            <div>
              <h2 id="winner-heading" className="text-base font-bold text-white">
                Monthly Winner Slide <span className="text-xs font-normal text-slate-400">(Optional)</span>
              </h2>
              <p className="text-xs text-slate-400">
                {state.includeWinnerSlide
                  ? isCardDeck
                    ? 'Generates a celebratory Monthly Winner card with banner & balloons. Inherits name, photo, value, and story from the selected card (override below if desired).'
                    : 'Winner name and photo are inherited automatically from the nominee selected in Section 02.'
                  : 'Winner slide is turned off. Toggle "Include Monthly Winner Slide" above or click Select Winner on any card to enable it.'}
              </p>
            </div>
          </div>

          {state.includeWinnerSlide ? (
            <div
              className={`flex items-center gap-3 rounded-xl border px-3.5 py-2 ${
                selectedWinner
                  ? 'border-[#d61f1f]/60 bg-red-950/55'
                  : 'border-dashed border-slate-700 bg-slate-950/80'
              }`}
            >
              {selectedWinner?.photo ? (
                <img
                  src={selectedWinner.photo.objectUrl}
                  alt="Selected winner portrait"
                  className="h-10 w-10 rounded-md object-cover object-[50%_35%]"
                />
              ) : (
                <div className="flex h-10 w-10 items-center justify-center rounded-md bg-slate-800 text-xs font-bold text-slate-400">
                  {selectedWinner ? `#${(state.winnerIndex ?? 0) + 1}` : '—'}
                </div>
              )}
              <div>
                <div className="text-[11px] font-semibold tracking-wide text-red-300/80 uppercase">
                  Inherited Winner
                </div>
                <div className="text-sm font-bold text-white">
                  {selectedWinner
                    ? selectedWinner.name.trim() || `Card ${(state.winnerIndex ?? 0) + 1} (unnamed)`
                    : 'No winner selected yet'}
                </div>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setIncludeWinnerSlide(true)}
              className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-700"
            >
              Enable Winner Slide
            </button>
          )}
        </div>

        {state.includeWinnerSlide && (
          <div className="mt-5 grid gap-4 border-t border-red-950/80 pt-5">
            <div>
              <div className="mb-1 flex items-center justify-between">
                <label
                  htmlFor="winner-category"
                  className="text-xs font-semibold text-slate-200"
                >
                  Recognized for:{' '}
                  {isCardDeck ? (
                    <span className="font-normal text-slate-400">
                      (Optional override &mdash; inherits from card)
                    </span>
                  ) : (
                    <span className="text-red-400">*</span>
                  )}
                </label>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  {categoryRemaining} left
                </span>
              </div>
              <input
                id="winner-category"
                type="text"
                maxLength={CHAR_LIMITS.category}
                value={state.winnerCategory}
                onChange={(e) => setWinnerCategory(e.target.value)}
                placeholder={
                  isCardDeck && selectedWinner?.recognizedFor
                    ? `Inherited: ${selectedWinner.recognizedFor}`
                    : 'e.g., Go the Extra Mile'
                }
                className={`w-full rounded-lg border bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 ${
                  fieldError('winnerCategory')
                    ? 'border-red-500/80 focus:border-red-400 focus:ring-red-900/50'
                    : 'border-slate-700 focus:border-red-500/70 focus:ring-red-500/20'
                }`}
              />
              {fieldError('winnerCategory') && (
                <p role="alert" className="mt-1 text-xs text-red-400">
                  {fieldError('winnerCategory')}
                </p>
              )}
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label
                  htmlFor="winner-summary"
                  className="text-xs font-semibold text-slate-200"
                >
                  Recognition Summary{' '}
                  {isCardDeck ? (
                    <span className="font-normal text-slate-400">
                      (Optional override &mdash; inherits from card)
                    </span>
                  ) : (
                    <span className="text-red-400">*</span>
                  )}
                </label>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  {summaryRemaining} left
                </span>
              </div>
              <textarea
                id="winner-summary"
                rows={3}
                maxLength={CHAR_LIMITS.summary}
                value={state.winnerSummary}
                onChange={(e) => setWinnerSummary(e.target.value)}
                placeholder={
                  isCardDeck && selectedWinner?.story
                    ? `Inherited: ${selectedWinner.story}`
                    : 'Summarize the key achievements, teamwork, or member service impact...'
                }
                className={`w-full resize-none rounded-lg border bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 ${
                  fieldError('winnerSummary')
                    ? 'border-red-500/80 focus:border-red-400 focus:ring-red-900/50'
                    : 'border-slate-700 focus:border-red-500/70 focus:ring-red-500/20'
                }`}
              />
              {fieldError('winnerSummary') && (
                <p role="alert" className="mt-1 text-xs text-red-400">
                  {fieldError('winnerSummary')}
                </p>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Validation summary & primary CTA */}
      {showValidation && !validation.valid && (
        <div
          role="alert"
          className="rounded-xl border border-red-800/70 bg-red-950/60 p-4 text-sm text-red-200"
        >
          <p className="font-semibold text-red-100">
            Please resolve the following before composing slides ({validation.errors.length}{' '}
            {validation.errors.length === 1 ? 'item' : 'items'}):
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs">
            {validation.errors.map((err, i) => (
              <li key={`${err.field}-${i}`}>{err.message}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-700/80 bg-slate-900 px-5 py-4 shadow-md">
        <p className="text-xs text-slate-400">
          All recognition data stays strictly in memory for this session and is cleared on refresh
          or reset.
        </p>
        <button
          type="button"
          onClick={attemptPreview}
          className="rounded-lg bg-[#b90404] px-6 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#d11313] focus:outline-none focus:ring-2 focus:ring-red-500/50"
        >
          Compose &amp; Preview {totalSlidesCount} {totalSlidesCount === 1 ? 'Slide' : 'Slides'} &rarr;
        </button>
      </div>
    </div>
  );
}
