import { buildSlideList } from '../engine/slideRenderer';
import type { NormalizedRecognitionData } from '../types/recognition';
import type { LoadedTemplatePackage } from '../types/template';
import {
  buildExportFilename,
  renderSlidePngBlob,
  triggerBlobDownload,
} from './pngExporter';

// Standard 16:9 widescreen page (13.333 in x 7.5 in = 960 x 540 PDF points)
const PDF_PAGE_WIDTH_PT = 960;
const PDF_PAGE_HEIGHT_PT = 540;

export async function buildCombinedPdfBytes(
  data: NormalizedRecognitionData,
  pkg: LoadedTemplatePackage,
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const slides = buildSlideList(data, pkg.manifest);
  const { PDFDocument } = await import('pdf-lib');

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle('BJ’s Team Member Spotlight Slides');
  pdfDoc.setCreator('TM Spotlight Studio v0.3.0');
  pdfDoc.setProducer('TM Spotlight Studio');

  // Render sequentially to keep peak memory low for larger card decks
  for (const slideSpec of slides) {
    const blob = await renderSlidePngBlob(data, pkg, slideSpec);
    const embedded = await pdfDoc.embedPng(new Uint8Array(await blob.arrayBuffer()));
    const page = pdfDoc.addPage([PDF_PAGE_WIDTH_PT, PDF_PAGE_HEIGHT_PT]);
    page.drawImage(embedded, { x: 0, y: 0, width: PDF_PAGE_WIDTH_PT, height: PDF_PAGE_HEIGHT_PT });
  }

  return { bytes: await pdfDoc.save(), pageCount: slides.length };
}

export async function exportCombinedPdf(
  data: NormalizedRecognitionData,
  pkg: LoadedTemplatePackage,
): Promise<number> {
  const { bytes, pageCount } = await buildCombinedPdfBytes(data, pkg);
  const blob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
  triggerBlobDownload(blob, buildExportFilename('bjs-tm-spotlight-slides', 'pdf', data.recognitionPeriod));
  return pageCount;
}
