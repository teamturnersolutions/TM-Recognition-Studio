import type { DecodedImageSource, NormalizedRecognitionData } from '../types/recognition';
import type {
  ImageBinding,
  ImageRegionSpec,
  LoadedTemplatePackage,
  RenderedSlideSpec,
  SlideKey,
  TemplateManifest,
  TextBinding,
  TextRegionSpec,
} from '../types/template';
import { renderCardSlide } from './cardRenderer';
import {
  computeBackgroundDrawRect,
  computeCoverCropRect,
  denormalizeRect,
  fitTextToBox,
  type PixelRect,
} from './geometry';
import { drawNeutralPlaceholder } from './placeholder';

function getSourceDimensions(source: DecodedImageSource): { width: number; height: number } {
  if ('naturalWidth' in source) {
    return { width: source.naturalWidth, height: source.naturalHeight };
  }
  return { width: source.width, height: source.height };
}

function slugifyName(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
}

export function buildSlideList(
  data: NormalizedRecognitionData,
  manifest: TemplateManifest,
): RenderedSlideSpec[] {
  const layoutMode = manifest.layoutMode ?? 'grid';

  if (layoutMode === 'card-deck') {
    const slides: RenderedSlideSpec[] = data.nominees.map((nominee, idx) => {
      const slug = slugifyName(nominee.name) || `card-${idx + 1}`;
      return {
        id: `card-${idx}`,
        kind: 'nominee-card',
        title: `${manifest.slides.nominees.title} — ${nominee.name}`,
        shortLabel: `Card ${idx + 1}: ${nominee.name}`,
        filenameBase: `bjs-spotlight-${idx + 1}-${slug}`,
        nomineeIndex: idx,
      };
    });

    if (data.includeWinnerSlide && data.winner) {
      slides.push({
        id: 'winner',
        kind: 'winner-card',
        title: `${manifest.slides.winner.title} — ${data.winner.name}`,
        shortLabel: `Winner: ${data.winner.name}`,
        filenameBase: `bjs-monthly-winner-${slugifyName(data.winner.name) || 'spotlight'}`,
      });
    }

    return slides;
  }

  const slides: RenderedSlideSpec[] = [
    {
      id: 'nominees',
      kind: 'nominees-grid',
      title: manifest.slides.nominees.title,
      shortLabel: `Slide 1: ${manifest.slides.nominees.title}`,
      filenameBase: 'bjs-tm-nominees',
    },
  ];

  if (data.includeWinnerSlide && data.winner) {
    slides.push({
      id: 'winner',
      kind: 'winner-grid',
      title: manifest.slides.winner.title,
      shortLabel: `Slide 2: ${manifest.slides.winner.title}`,
      filenameBase: 'bjs-tm-of-the-month',
    });
  }

  return slides;
}

export function resolveImageBinding(
  data: NormalizedRecognitionData,
  binding: ImageBinding,
): DecodedImageSource | null {
  if (binding === 'winner.photo') {
    return data.winner?.photo ?? null;
  }
  const match = /^nominee\.(\d)\.photo$/.exec(binding);
  if (!match) {
    return null;
  }
  return data.nominees[Number(match[1])]?.photo ?? null;
}

export function resolveTextBinding(
  data: NormalizedRecognitionData,
  binding: TextBinding,
): string {
  switch (binding) {
    case 'winner.name':
      return data.winner?.name ?? '';
    case 'winner.storeDepartment':
      return data.winner?.storeDepartment ?? '';
    case 'winner.category':
      return data.winner?.category ?? '';
    case 'winner.summary':
      return data.winner?.summary ?? '';
    default: {
      const match = /^nominee\.(\d)\.name$/.exec(binding);
      if (!match) {
        return '';
      }
      return data.nominees[Number(match[1])]?.name ?? '';
    }
  }
}

function buildRoundedRectPath(ctx: CanvasRenderingContext2D, rect: PixelRect): void {
  const radius = Math.min(rect.borderRadius, rect.width / 2, rect.height / 2);
  ctx.beginPath();
  if (radius <= 0) {
    ctx.rect(rect.x, rect.y, rect.width, rect.height);
    return;
  }
  ctx.moveTo(rect.x + radius, rect.y);
  ctx.lineTo(rect.x + rect.width - radius, rect.y);
  ctx.quadraticCurveTo(rect.x + rect.width, rect.y, rect.x + rect.width, rect.y + radius);
  ctx.lineTo(rect.x + rect.width, rect.y + rect.height - radius);
  ctx.quadraticCurveTo(
    rect.x + rect.width,
    rect.y + rect.height,
    rect.x + rect.width - radius,
    rect.y + rect.height,
  );
  ctx.lineTo(rect.x + radius, rect.y + rect.height);
  ctx.quadraticCurveTo(rect.x, rect.y + rect.height, rect.x, rect.y + rect.height - radius);
  ctx.lineTo(rect.x, rect.y + radius);
  ctx.quadraticCurveTo(rect.x, rect.y, rect.x + radius, rect.y);
  ctx.closePath();
}

function formatCanvasFont(region: TextRegionSpec, fontSizePx: number): string {
  const family = region.font.family.includes(' ')
    ? `"${region.font.family}"`
    : region.font.family;
  return `${region.font.style} ${region.font.weight} ${fontSizePx}px ${family}, system-ui, -apple-system, sans-serif`;
}

function renderImageRegion(
  ctx: CanvasRenderingContext2D,
  region: ImageRegionSpec,
  source: DecodedImageSource | null,
  canvasWidth: number,
  canvasHeight: number,
): void {
  const rect = denormalizeRect(region.rect, canvasWidth, canvasHeight);
  ctx.save();
  buildRoundedRectPath(ctx, rect);
  ctx.clip();

  if (source) {
    const dims = getSourceDimensions(source);
    const crop = computeCoverCropRect(
      dims.width,
      dims.height,
      rect.width,
      rect.height,
      region.focalPoint ?? { x: 0.5, y: 0.35 },
    );
    ctx.drawImage(source, crop.sx, crop.sy, crop.sw, crop.sh, rect.x, rect.y, rect.width, rect.height);
  } else if (region.placeholder.mode === 'neutral-silhouette') {
    drawNeutralPlaceholder(
      ctx,
      rect,
      region.placeholder.backgroundColor,
      region.placeholder.foregroundColor,
    );
  }

  ctx.restore();
}

function renderTextRegion(
  ctx: CanvasRenderingContext2D,
  region: TextRegionSpec,
  rawValue: string,
  canvasWidth: number,
  canvasHeight: number,
): void {
  const rect = denormalizeRect(region.rect, canvasWidth, canvasHeight);
  ctx.save();
  buildRoundedRectPath(ctx, rect);
  ctx.clip();

  if (region.maskFill) {
    ctx.fillStyle = region.maskFill;
    ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
  }

  const combined = rawValue.trim().length > 0 ? `${region.prefix ?? ''}${rawValue}` : '';
  const formatted =
    region.font.textTransform === 'uppercase' ? combined.toUpperCase() : combined;

  if (formatted.length > 0) {
    const padX = (region.padding?.x ?? 0) * canvasWidth;
    const padY = (region.padding?.y ?? 0) * canvasHeight;
    const innerX = rect.x + padX;
    const innerY = rect.y + padY;
    const innerW = Math.max(1, rect.width - padX * 2);
    const innerH = Math.max(1, rect.height - padY * 2);

    const layout = fitTextToBox(
      formatted,
      innerW,
      innerH,
      region.font,
      region.maxLines,
      region.overflow,
      (sample, fontSizePx) => {
        ctx.font = formatCanvasFont(region, fontSizePx);
        return ctx.measureText(sample).width;
      },
    );

    ctx.font = formatCanvasFont(region, layout.fontSizePx);
    ctx.fillStyle = region.font.color;
    ctx.textBaseline = 'middle';
    ctx.textAlign = region.align;

    const anchorX =
      region.align === 'left'
        ? innerX
        : region.align === 'right'
          ? innerX + innerW
          : innerX + innerW / 2;

    const totalTextHeight = layout.lines.length * layout.lineHeightPx;
    let startY = innerY + layout.lineHeightPx / 2;
    if (region.verticalAlign === 'middle') {
      startY = innerY + (innerH - totalTextHeight) / 2 + layout.lineHeightPx / 2;
    } else if (region.verticalAlign === 'bottom') {
      startY = innerY + innerH - totalTextHeight + layout.lineHeightPx / 2;
    }

    layout.lines.forEach((line, lineIndex) => {
      ctx.fillText(line, anchorX, startY + lineIndex * layout.lineHeightPx);
    });
  }

  ctx.restore();
}

function renderGridSlide(
  ctx: CanvasRenderingContext2D,
  data: NormalizedRecognitionData,
  pkg: LoadedTemplatePackage,
  slideKey: SlideKey,
): void {
  const { width, height } = pkg.manifest.canvas;
  const slideDef = pkg.manifest.slides[slideKey];
  const bgImage = pkg.backgrounds[slideKey];

  ctx.fillStyle = slideDef.background.backdropColor;
  ctx.fillRect(0, 0, width, height);

  if (bgImage) {
    const bgRect = computeBackgroundDrawRect(
      bgImage.naturalWidth,
      bgImage.naturalHeight,
      width,
      height,
      slideDef.background.fit,
    );
    ctx.drawImage(bgImage, bgRect.sx, bgRect.sy, bgRect.sw, bgRect.sh, bgRect.dx, bgRect.dy, bgRect.dw, bgRect.dh);
  }

  for (const imageRegion of slideDef.imageRegions) {
    renderImageRegion(ctx, imageRegion, resolveImageBinding(data, imageRegion.binding), width, height);
  }

  for (const textRegion of slideDef.textRegions) {
    renderTextRegion(ctx, textRegion, resolveTextBinding(data, textRegion.binding), width, height);
  }
}

export function renderSlide(
  canvas: HTMLCanvasElement,
  data: NormalizedRecognitionData,
  pkg: LoadedTemplatePackage,
  slideSpec: RenderedSlideSpec,
): void {
  const { width, height } = pkg.manifest.canvas;
  if (canvas.width !== width) {
    canvas.width = width;
  }
  if (canvas.height !== height) {
    canvas.height = height;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to acquire 2D rendering context.');
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  if (slideSpec.kind === 'nominee-card' || slideSpec.kind === 'winner-card') {
    renderCardSlide(ctx, data, pkg, slideSpec);
    return;
  }

  renderGridSlide(ctx, data, pkg, slideSpec.kind === 'winner-grid' ? 'winner' : 'nominees');
}

export function renderSlideToOffscreenCanvas(
  data: NormalizedRecognitionData,
  pkg: LoadedTemplatePackage,
  slideSpec: RenderedSlideSpec,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = pkg.manifest.canvas.width;
  canvas.height = pkg.manifest.canvas.height;
  renderSlide(canvas, data, pkg, slideSpec);
  return canvas;
}
