import { useEffect, useMemo, useRef, useState } from 'react';
import { buildSlideList, renderSlide } from '../engine/slideRenderer';
import { exportCombinedPdf } from '../export/pdfExporter';
import { exportAllSlidesPng, exportSlidePng } from '../export/pngExporter';
import type { ValidationResult } from '../types/recognition';
import type { LoadedTemplatePackage } from '../types/template';
import { PublishModal } from './publication/PublishModal';

interface PreviewExportViewProps {
  validation: ValidationResult;
  activeTemplate: LoadedTemplatePackage;
  onReturnToEdit: () => void;
}

export function PreviewExportView({
  validation,
  activeTemplate,
  onReturnToEdit,
}: PreviewExportViewProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [exporting, setExporting] = useState<'current-png' | 'all-png' | 'pdf' | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportSuccess, setExportSuccess] = useState<string | null>(null);
  const [publishModalOpen, setPublishModalOpen] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const slides = useMemo(() => {
    if (!validation.valid || !validation.normalized) {
      return [];
    }
    return buildSlideList(validation.normalized, activeTemplate.manifest);
  }, [validation, activeTemplate.manifest]);

  const safeIndex = slides.length > 0 ? Math.min(activeIndex, slides.length - 1) : 0;
  const activeSlideSpec = slides[safeIndex] ?? null;

  useEffect(() => {
    if (activeIndex !== safeIndex) {
      setActiveIndex(safeIndex);
    }
  }, [activeIndex, safeIndex]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    if (!validation.valid || !validation.normalized || !activeSlideSpec) {
      canvas.width = 0;
      canvas.height = 0;
      return;
    }

    let cancelled = false;
    const draw = async () => {
      if (document.fonts) {
        await document.fonts.ready;
      }
      if (cancelled || !canvasRef.current || !validation.normalized) {
        return;
      }
      renderSlide(canvasRef.current, validation.normalized, activeTemplate, activeSlideSpec);
    };

    void draw();

    return () => {
      cancelled = true;
    };
  }, [validation, activeTemplate, activeSlideSpec]);

  useEffect(() => {
    const canvas = canvasRef.current;
    return () => {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    };
  }, []);

  if (!validation.valid || !validation.normalized || !activeSlideSpec) {
    return (
      <section className="rounded-xl border border-amber-800/70 bg-slate-900 p-6 shadow-sm">
        <h2 className="text-lg font-bold text-white">Recognition Data Incomplete</h2>
        <p className="mt-1 text-sm text-slate-300">
          Complete all required fields in the Recognition Builder before previewing or exporting
          slides.
        </p>
        <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-red-300">
          {validation.errors.map((err, i) => (
            <li key={`${err.field}-${i}`}>{err.message}</li>
          ))}
        </ul>
        <button
          type="button"
          onClick={onReturnToEdit}
          className="mt-5 rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-700"
        >
          &larr; Return to Recognition Builder
        </button>
      </section>
    );
  }

  const normalizedData = validation.normalized;
  const { width, height } = activeTemplate.manifest.canvas;

  const handleExportCurrentPng = async () => {
    setExportError(null);
    setExportSuccess(null);
    setExporting('current-png');
    try {
      await exportSlidePng(normalizedData, activeTemplate, activeSlideSpec);
      setExportSuccess(
        `Downloaded "${activeSlideSpec.shortLabel}" PNG (${width} × ${height}).`,
      );
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'PNG export failed.');
    } finally {
      setExporting(null);
    }
  };

  const handleExportAllPngs = async () => {
    setExportError(null);
    setExportSuccess(null);
    setExporting('all-png');
    try {
      const count = await exportAllSlidesPng(normalizedData, activeTemplate);
      setExportSuccess(`Downloaded all ${count} slide PNGs (${width} × ${height}).`);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'Batch PNG export failed.');
    } finally {
      setExporting(null);
    }
  };

  const handleExportPdf = async () => {
    setExportError(null);
    setExportSuccess(null);
    setExporting('pdf');
    try {
      const pages = await exportCombinedPdf(normalizedData, activeTemplate);
      setExportSuccess(
        `Downloaded combined ${pages}-page PDF (16:9 widescreen).`,
      );
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'PDF export failed.');
    } finally {
      setExporting(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top toolbar: Slide switcher + Return to editing */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900 p-4 shadow-sm">
        <div role="tablist" aria-label="Slide selector" className="flex flex-wrap gap-2">
          {slides.map((slide, idx) => (
            <button
              key={slide.id}
              type="button"
              role="tab"
              aria-selected={safeIndex === idx}
              onClick={() => setActiveIndex(idx)}
              className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition sm:text-sm ${
                safeIndex === idx
                  ? slide.kind === 'winner-card' || slide.kind === 'winner-grid'
                    ? 'bg-amber-600 text-white shadow-xs'
                    : 'bg-[#b90404] text-white shadow-xs'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white'
              }`}
            >
              {slide.shortLabel}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onReturnToEdit}
          className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-semibold text-slate-200 transition hover:bg-slate-700 hover:text-white"
        >
          &larr; Return to Editing
        </button>
      </div>

      {/* Live 1920x1080 deterministic preview stage */}
      <section className="rounded-xl border border-slate-800 bg-slate-900 p-4 shadow-sm sm:p-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
          <span className="font-semibold text-white">
            Slide {safeIndex + 1} of {slides.length} &mdash; {activeSlideSpec.title}
            {normalizedData.recognitionPeriod ? ` (${normalizedData.recognitionPeriod})` : ''}
          </span>
          <div className="flex items-center gap-2">
            {slides.length > 1 && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={safeIndex === 0}
                  onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
                  className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-40"
                >
                  &larr; Prev
                </button>
                <button
                  type="button"
                  disabled={safeIndex >= slides.length - 1}
                  onClick={() => setActiveIndex((i) => Math.min(slides.length - 1, i + 1))}
                  className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-40"
                >
                  Next &rarr;
                </button>
              </div>
            )}
            <span className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1 font-mono text-[11px] text-slate-200">
              {width} &times; {height} px &middot; 16:9
            </span>
          </div>
        </div>

        <div className="mx-auto w-full max-w-5xl overflow-hidden rounded-lg bg-black shadow-2xl ring-1 ring-white/10">
          <canvas
            ref={canvasRef}
            width={width}
            height={height}
            aria-label={`Preview of ${activeSlideSpec.title}`}
            className="block aspect-video h-auto w-full"
          />
        </div>
      </section>

      {/* Export Actions */}
      <section className="rounded-xl border border-slate-800 bg-slate-900 p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-white">Export Finished Slides</h2>
            <p className="text-xs text-slate-400">
              Exports are generated directly from the fixed {width} &times; {height} composition
              engine with zero UI chrome.
            </p>
          </div>
          <span className="rounded-full bg-emerald-950/70 px-3 py-1 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-800">
            Export Resolution: {width} &times; {height} (16:9)
          </span>
        </div>

        <div className={`grid gap-3 ${slides.length > 1 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
          <button
            type="button"
            disabled={exporting !== null}
            onClick={handleExportCurrentPng}
            className="flex flex-col items-start rounded-lg border border-slate-700 bg-slate-950 px-4 py-3 text-left transition hover:border-slate-500 hover:bg-slate-800 disabled:opacity-60"
          >
            <span className="text-sm font-semibold text-white">
              {exporting === 'current-png' ? 'Exporting PNG…' : 'Download Current Slide (PNG)'}
            </span>
            <span className="mt-0.5 text-xs text-slate-400">
              {activeSlideSpec.shortLabel} &middot; 1920&times;1080
            </span>
          </button>

          {slides.length > 1 && (
            <button
              type="button"
              disabled={exporting !== null}
              onClick={handleExportAllPngs}
              className="flex flex-col items-start rounded-lg border border-slate-700 bg-slate-950 px-4 py-3 text-left transition hover:border-slate-500 hover:bg-slate-800 disabled:opacity-60"
            >
              <span className="text-sm font-semibold text-white">
                {exporting === 'all-png'
                  ? 'Exporting All PNGs…'
                  : `Download All ${slides.length} Slides (PNG)`}
              </span>
              <span className="mt-0.5 text-xs text-slate-400">
                Individual 1920&times;1080 PNG files
              </span>
            </button>
          )}

          <button
            type="button"
            disabled={exporting !== null}
            onClick={handleExportPdf}
            className="flex flex-col items-start rounded-lg bg-[#b90404] px-4 py-3 text-left text-white shadow-xs transition hover:bg-[#d11313] disabled:opacity-60"
          >
            <span className="text-sm font-semibold">
              {exporting === 'pdf' ? 'Building PDF…' : 'Download Combined PDF'}
            </span>
            <span className="mt-0.5 text-xs text-red-100">
              All {slides.length} {slides.length === 1 ? 'slide' : 'slides'} &middot; 16:9 widescreen
            </span>
          </button>
        </div>

        {exportSuccess && (
          <p
            role="status"
            className="mt-3 rounded-lg border border-emerald-800/70 bg-emerald-950/60 px-3 py-2 text-xs font-medium text-emerald-200"
          >
            {exportSuccess}
          </p>
        )}

        {exportError && (
          <p
            role="alert"
            className="mt-3 rounded-lg border border-red-800/70 bg-red-950/60 px-3 py-2 text-xs font-medium text-red-200"
          >
            {exportError}
          </p>
        )}
      </section>

      {/* Publish to Digital Signage Action */}
      <section className="rounded-xl border border-sky-500/30 bg-[#0d1726] p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-white">
              Publish to DC Digital Signage
            </h2>
            <p className="mt-0.5 text-xs text-slate-300">
              Distribute these {slides.length} {slides.length === 1 ? 'slide' : 'slides'} directly
              to DC 546, DC 582, or DC 820 Skykit Web View signage displays.
            </p>
          </div>
          <button
            type="button"
            disabled={exporting !== null}
            onClick={() => setPublishModalOpen(true)}
            className="rounded-lg bg-sky-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-400/50 disabled:opacity-50"
          >
            Publish Slides &rarr;
          </button>
        </div>
      </section>

      <PublishModal
        open={publishModalOpen}
        data={normalizedData}
        activeTemplate={activeTemplate}
        onClose={() => setPublishModalOpen(false)}
      />
    </div>
  );
}
