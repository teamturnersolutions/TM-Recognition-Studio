import type { DecodedImageSource, NormalizedRecognitionData } from '../types/recognition';
import type {
  CardSlideThemeSpec,
  LoadedTemplatePackage,
  RenderedSlideSpec,
} from '../types/template';
import {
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

function roundedRectPath(ctx: CanvasRenderingContext2D, rect: PixelRect): void {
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

function drawFivePointStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerRadius: number,
  innerRadius: number,
  fillColor: string,
): void {
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outerRadius : innerRadius;
    const angle = (Math.PI / 5) * i - Math.PI / 2;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    if (i === 0) {
      ctx.moveTo(x, y);
    } else {
      ctx.lineTo(x, y);
    }
  }
  ctx.closePath();
  ctx.fillStyle = fillColor;
  ctx.fill();
  ctx.restore();
}

function drawMapPinIcon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  color: string,
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2.5, size * 0.095);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const r = size * 0.34;
  const headY = cy - size * 0.1;

  ctx.beginPath();
  ctx.arc(cx, headY, r, Math.PI * 0.82, Math.PI * 2.18, false);
  ctx.quadraticCurveTo(cx + r * 0.65, cy + size * 0.24, cx, cy + size * 0.48);
  ctx.quadraticCurveTo(cx - r * 0.65, cy + size * 0.24, cx - r * Math.cos(Math.PI * 0.18), headY + r * Math.sin(Math.PI * 0.18));
  ctx.closePath();
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, headY, r * 0.36, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawTrendChartIcon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string,
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2.5, size * 0.095);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Axes
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x, y + size);
  ctx.lineTo(x + size, y + size);
  ctx.stroke();

  // Rising line
  ctx.beginPath();
  ctx.moveTo(x + size * 0.18, y + size * 0.72);
  ctx.lineTo(x + size * 0.44, y + size * 0.42);
  ctx.lineTo(x + size * 0.64, y + size * 0.56);
  ctx.lineTo(x + size * 0.92, y + size * 0.2);
  ctx.stroke();
  ctx.restore();
}

function drawBalloon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  color: string,
  tiltRad: number,
  stringLength: number,
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(tiltRad);

  // Curved string below balloon knot
  ctx.beginPath();
  ctx.moveTo(0, ry + 8);
  ctx.bezierCurveTo(
    -rx * 0.45,
    ry + stringLength * 0.35,
    rx * 0.45,
    ry + stringLength * 0.68,
    -rx * 0.15,
    ry + stringLength,
  );
  ctx.strokeStyle = 'rgba(100, 116, 139, 0.45)';
  ctx.lineWidth = 2.2;
  ctx.stroke();

  // Balloon knot
  ctx.beginPath();
  ctx.moveTo(-7, ry + 8);
  ctx.lineTo(7, ry + 8);
  ctx.lineTo(0, ry - 2);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();

  // Balloon body with subtle glossy specular shading
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  const grad = ctx.createRadialGradient(
    -rx * 0.32,
    -ry * 0.32,
    rx * 0.08,
    0,
    0,
    ry * 1.15,
  );
  grad.addColorStop(0, 'rgba(255, 255, 255, 0.75)');
  grad.addColorStop(0.28, color);
  grad.addColorStop(1, color);
  ctx.fillStyle = grad;
  ctx.fill();

  // Subtle dark rim tint on bottom-right
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.12)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Specular highlight arc
  ctx.beginPath();
  ctx.ellipse(-rx * 0.34, -ry * 0.28, rx * 0.15, ry * 0.28, -0.35, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.fill();

  ctx.restore();
}

function drawCelebrationBackdrop(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  theme: CardSlideThemeSpec,
): void {
  // Subtle celebratory warm-neutral gradient backdrop
  const bgGrad = ctx.createLinearGradient(0, 0, width, height);
  bgGrad.addColorStop(0, '#F5F3F1');
  bgGrad.addColorStop(0.5, '#F1F3F6');
  bgGrad.addColorStop(1, '#F6F1F2');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  const palette = theme.winnerBanner.balloonColors;
  const c0 = palette[0] ?? '#C8102E';
  const c1 = palette[1] ?? '#EAB308';
  const c2 = palette[2] ?? '#E0314B';
  const c3 = palette[3] ?? '#F59E0B';
  const c4 = palette[4] ?? '#CBD5E1';

  // Left celebratory balloon cluster (framed cleanly outside the card)
  drawBalloon(ctx, width * 0.055, height * 0.24, 58, 72, c4, -0.14, 240);
  drawBalloon(ctx, width * 0.025, height * 0.36, 52, 66, c1, -0.2, 260);
  drawBalloon(ctx, width * 0.072, height * 0.44, 64, 80, c0, 0.08, 280);
  drawBalloon(ctx, width * 0.036, height * 0.66, 48, 60, c3, -0.08, 210);

  // Right celebratory balloon cluster
  drawBalloon(ctx, width * 0.945, height * 0.22, 60, 75, c0, 0.14, 250);
  drawBalloon(ctx, width * 0.975, height * 0.35, 52, 65, c4, 0.18, 255);
  drawBalloon(ctx, width * 0.928, height * 0.45, 62, 78, c1, -0.1, 275);
  drawBalloon(ctx, width * 0.962, height * 0.68, 50, 62, c2, 0.1, 210);

  // Crisp subtle confetti accents along left/right edges
  const confetti = [
    { x: 0.03, y: 0.1, w: 14, h: 7, rot: 0.4, color: c1 },
    { x: 0.08, y: 0.13, w: 12, h: 6, rot: -0.5, color: c0 },
    { x: 0.04, y: 0.54, w: 13, h: 6, rot: 0.7, color: c0 },
    { x: 0.06, y: 0.85, w: 14, h: 7, rot: -0.3, color: c1 },
    { x: 0.96, y: 0.09, w: 14, h: 7, rot: -0.4, color: c1 },
    { x: 0.92, y: 0.14, w: 12, h: 6, rot: 0.5, color: c0 },
    { x: 0.95, y: 0.55, w: 13, h: 6, rot: -0.6, color: c3 },
    { x: 0.94, y: 0.86, w: 14, h: 7, rot: 0.35, color: c0 },
  ];
  for (const piece of confetti) {
    ctx.save();
    ctx.translate(piece.x * width, piece.y * height);
    ctx.rotate(piece.rot);
    ctx.fillStyle = piece.color;
    ctx.globalAlpha = 0.72;
    ctx.fillRect(-piece.w / 2, -piece.h / 2, piece.w, piece.h);
    ctx.restore();
  }
}

function drawWinnerBanner(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  theme: CardSlideThemeSpec,
  period?: string,
): void {
  const banner = theme.winnerBanner;
  const rect = denormalizeRect(banner.rect, width, height);

  ctx.save();
  ctx.shadowColor = 'rgba(15, 23, 42, 0.18)';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 6;
  roundedRectPath(ctx, rect);
  const grad = ctx.createLinearGradient(rect.x, rect.y, rect.x + rect.width, rect.y + rect.height);
  grad.addColorStop(0, banner.backgroundStart);
  grad.addColorStop(1, banner.backgroundEnd);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.restore();

  // Crisp golden outline inset
  ctx.save();
  const insetRect: PixelRect = {
    x: rect.x + 5,
    y: rect.y + 5,
    width: rect.width - 10,
    height: rect.height - 10,
    borderRadius: Math.max(0, rect.borderRadius - 4),
  };
  roundedRectPath(ctx, insetRect);
  ctx.strokeStyle = banner.borderGold;
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // Banner headline + optional period subtitle
  const headline = banner.text;
  const hasPeriod = Boolean(period && period.trim().length > 0);
  const headlineY = hasPeriod ? rect.y + rect.height * 0.42 : rect.y + rect.height * 0.52;

  const fontSpec = {
    family: theme.fontFamily,
    weight: 700,
    style: 'normal' as const,
    maxSizePx: hasPeriod ? 38 : 42,
    minSizePx: 22,
    lineHeight: 1.1,
    color: banner.textColor,
  };
  const layout = fitTextToBox(
    headline,
    rect.width - 200,
    rect.height * 0.65,
    fontSpec,
    1,
    'shrink-then-ellipsis',
    (sample, px) => {
      ctx.font = `700 ${px}px "${theme.fontFamily}", system-ui, sans-serif`;
      return ctx.measureText(sample).width;
    },
  );

  ctx.font = `700 ${layout.fontSizePx}px "${theme.fontFamily}", system-ui, sans-serif`;
  ctx.fillStyle = banner.textColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const drawnHeadline = layout.lines[0] ?? headline;
  const headlineWidth = ctx.measureText(drawnHeadline).width;
  ctx.fillText(drawnHeadline, rect.x + rect.width / 2, headlineY);

  // Flanking golden stars
  const starOffset = Math.min(rect.width * 0.44, headlineWidth / 2 + 44);
  drawFivePointStar(ctx, rect.x + rect.width / 2 - starOffset, headlineY, 18, 8, banner.borderGold);
  drawFivePointStar(ctx, rect.x + rect.width / 2 + starOffset, headlineY, 18, 8, banner.borderGold);

  if (hasPeriod && period) {
    ctx.font = `600 20px "${theme.fontFamily}", system-ui, sans-serif`;
    ctx.fillStyle = '#FDE68A';
    ctx.fillText(period.trim().toUpperCase(), rect.x + rect.width / 2, rect.y + rect.height * 0.78);
  }
  ctx.restore();
}

interface CardSubject {
  name: string;
  photo: DecodedImageSource | null;
  location: string;
  recognizedFor: string;
  story: string;
}

function drawSpotlightCard(
  ctx: CanvasRenderingContext2D,
  cardRect: PixelRect,
  theme: CardSlideThemeSpec,
  subject: CardSubject,
  options: { period?: string; borderColor?: string; borderWidth?: number; showPeriodBadge?: boolean },
): void {
  // Elevated white card container
  ctx.save();
  ctx.shadowColor = 'rgba(15, 23, 42, 0.11)';
  ctx.shadowBlur = 30;
  ctx.shadowOffsetY = 10;
  roundedRectPath(ctx, cardRect);
  ctx.fillStyle = theme.cardSurface;
  ctx.fill();
  ctx.restore();

  ctx.save();
  roundedRectPath(ctx, cardRect);
  ctx.strokeStyle = options.borderColor ?? theme.cardBorder;
  ctx.lineWidth = options.borderWidth ?? 2;
  ctx.stroke();
  ctx.clip();

  // Proportional inner layout metrics scaled to card dimensions
  const padX = cardRect.width * 0.044;
  const padY = cardRect.height * 0.056;
  const headerHeight = cardRect.height * 0.135;

  // 1. Header row: Crimson Star Circle + "BJ'S RECOGNITION SPOTLIGHT" + optional date badge
  const starCircleR = Math.min(headerHeight * 0.41, 48);
  const starCx = cardRect.x + padX + starCircleR + 4;
  const starCy = cardRect.y + padY + headerHeight * 0.45;

  ctx.beginPath();
  ctx.arc(starCx, starCy, starCircleR, 0, Math.PI * 2);
  ctx.fillStyle = theme.accentPrimary;
  ctx.fill();
  drawFivePointStar(ctx, starCx, starCy, starCircleR * 0.62, starCircleR * 0.27, '#FFFFFF');

  const titleX = starCx + starCircleR + cardRect.width * 0.024;
  const headerFontSize = Math.round(Math.min(46, Math.max(30, cardRect.height * 0.046)));
  ctx.font = `700 ${headerFontSize}px "${theme.fontFamily}", system-ui, sans-serif`;
  ctx.fillStyle = theme.accentPrimary;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(theme.headerTitle, titleX, starCy + 1);

  if (options.showPeriodBadge && options.period && options.period.trim().length > 0) {
    const periodText = options.period.trim();
    const badgeFontSize = Math.round(Math.max(18, cardRect.height * 0.023));
    ctx.font = `600 ${badgeFontSize}px "${theme.fontFamily}", system-ui, sans-serif`;
    const textW = ctx.measureText(periodText).width;
    const badgeW = textW + 34;
    const badgeH = badgeFontSize + 20;
    const badgeRect: PixelRect = {
      x: cardRect.x + cardRect.width - padX - badgeW,
      y: starCy - badgeH / 2,
      width: badgeW,
      height: badgeH,
      borderRadius: badgeH / 2,
    };
    roundedRectPath(ctx, badgeRect);
    ctx.fillStyle = '#F8FAFC';
    ctx.fill();
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = '#475569';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(periodText, badgeRect.x + badgeRect.width / 2, badgeRect.y + badgeRect.height / 2 + 1);
  }

  // 2. Body two-column layout
  const bodyTop = cardRect.y + padY + headerHeight + cardRect.height * 0.025;
  const bodyHeight = cardRect.y + cardRect.height - padY - bodyTop;
  const bodyWidth = cardRect.width - padX * 2;
  const colGap = bodyWidth * 0.042;
  const photoWidth = bodyWidth * 0.445;
  const rightX = cardRect.x + padX + photoWidth + colGap;
  const rightWidth = bodyWidth - photoWidth - colGap;

  // Left Column: Portrait Photo (cover-cropped, portrait-friendly focal point)
  const photoRect: PixelRect = {
    x: cardRect.x + padX,
    y: bodyTop,
    width: photoWidth,
    height: bodyHeight,
    borderRadius: 6,
  };

  ctx.save();
  roundedRectPath(ctx, photoRect);
  ctx.clip();
  if (subject.photo) {
    const dims = getSourceDimensions(subject.photo);
    const crop = computeCoverCropRect(dims.width, dims.height, photoRect.width, photoRect.height, {
      x: 0.5,
      y: 0.3,
    });
    ctx.drawImage(
      subject.photo,
      crop.sx,
      crop.sy,
      crop.sw,
      crop.sh,
      photoRect.x,
      photoRect.y,
      photoRect.width,
      photoRect.height,
    );
  } else {
    drawNeutralPlaceholder(
      ctx,
      photoRect,
      theme.placeholderBackground,
      theme.placeholderForeground,
    );
  }
  ctx.restore();

  // Right Column: Name -> Location -> Recognized For Pill -> Story Callout
  let cursorY = bodyTop + bodyHeight * 0.015;

  // 2a. Team Member Name
  const nameMaxH = bodyHeight * 0.145;
  const nameFontSpec = {
    family: theme.fontFamily,
    weight: 700,
    style: 'normal' as const,
    maxSizePx: Math.round(Math.min(72, bodyHeight * 0.105)),
    minSizePx: 32,
    lineHeight: 1.12,
    color: theme.nameColor,
  };
  const nameLayout = fitTextToBox(
    subject.name,
    rightWidth,
    nameMaxH,
    nameFontSpec,
    1,
    'shrink-then-ellipsis',
    (sample, px) => {
      ctx.font = `700 ${px}px "${theme.fontFamily}", system-ui, sans-serif`;
      return ctx.measureText(sample).width;
    },
  );
  ctx.font = `700 ${nameLayout.fontSizePx}px "${theme.fontFamily}", system-ui, sans-serif`;
  ctx.fillStyle = theme.nameColor;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(nameLayout.lines[0] ?? subject.name, rightX, cursorY);
  cursorY += nameLayout.lineHeightPx + bodyHeight * 0.022;

  // 2b. Location Row (optional)
  if (subject.location.trim().length > 0) {
    const locFontSize = Math.round(Math.min(34, Math.max(22, bodyHeight * 0.048)));
    const pinSize = locFontSize * 1.15;
    const rowMidY = cursorY + locFontSize * 0.55;
    drawMapPinIcon(ctx, rightX + pinSize * 0.42, rowMidY, pinSize, theme.accentPrimary);

    const locTextX = rightX + pinSize + 14;
    const locLayout = fitTextToBox(
      subject.location.trim(),
      rightWidth - (pinSize + 14),
      locFontSize * 1.35,
      {
        family: theme.fontFamily,
        weight: 500,
        style: 'normal',
        maxSizePx: locFontSize,
        minSizePx: 18,
        lineHeight: 1.2,
        color: theme.locationColor,
      },
      1,
      'shrink-then-ellipsis',
      (sample, px) => {
        ctx.font = `600 ${px}px "${theme.fontFamily}", system-ui, sans-serif`;
        return ctx.measureText(sample).width;
      },
    );
    ctx.font = `600 ${locLayout.fontSizePx}px "${theme.fontFamily}", system-ui, sans-serif`;
    ctx.fillStyle = theme.locationColor;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(locLayout.lines[0] ?? subject.location.trim(), locTextX, rowMidY);
    cursorY += locFontSize * 1.35 + bodyHeight * 0.032;
  }

  // 2c. Value / Recognized For Pill (amber/gold pill matching reference card)
  if (subject.recognizedFor.trim().length > 0) {
    const pillHeight = Math.round(Math.min(78, Math.max(54, bodyHeight * 0.112)));
    const pillIconSize = Math.round(pillHeight * 0.36);
    const pillPadX = Math.round(pillHeight * 0.44);
    const maxPillTextW = rightWidth - pillPadX * 2 - pillIconSize - 18;

    const pillLayout = fitTextToBox(
      subject.recognizedFor.trim(),
      maxPillTextW,
      pillHeight * 0.72,
      {
        family: theme.fontFamily,
        weight: 600,
        style: 'normal',
        maxSizePx: Math.round(Math.min(32, pillHeight * 0.42)),
        minSizePx: 18,
        lineHeight: 1.15,
        color: theme.pillTextColor,
      },
      1,
      'shrink-then-ellipsis',
      (sample, px) => {
        ctx.font = `600 ${px}px "${theme.fontFamily}", system-ui, sans-serif`;
        return ctx.measureText(sample).width;
      },
    );

    const pillText = pillLayout.lines[0] ?? subject.recognizedFor.trim();
    ctx.font = `600 ${pillLayout.fontSizePx}px "${theme.fontFamily}", system-ui, sans-serif`;
    const measuredW = ctx.measureText(pillText).width;
    const pillWidth = Math.min(rightWidth, measuredW + pillPadX * 2 + pillIconSize + 18);

    const pillRect: PixelRect = {
      x: rightX,
      y: cursorY,
      width: pillWidth,
      height: pillHeight,
      borderRadius: pillHeight / 2,
    };

    roundedRectPath(ctx, pillRect);
    ctx.fillStyle = theme.pillBackground;
    ctx.fill();
    ctx.strokeStyle = theme.pillBorder;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    const iconX = pillRect.x + pillPadX;
    const iconY = pillRect.y + (pillHeight - pillIconSize) / 2;
    drawTrendChartIcon(ctx, iconX, iconY, pillIconSize, theme.pillTextColor);

    ctx.fillStyle = theme.pillTextColor;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(pillText, iconX + pillIconSize + 16, pillRect.y + pillHeight / 2 + 1);

    cursorY += pillHeight + bodyHeight * 0.055;
  }

  // 2d. "THE RECOGNITION STORY" Callout Box (fills remaining height cleanly)
  const storyTop = Math.max(cursorY, bodyTop + bodyHeight * 0.44);
  const storyHeight = Math.max(140, bodyTop + bodyHeight - storyTop);
  const storyRect: PixelRect = {
    x: rightX,
    y: storyTop,
    width: rightWidth,
    height: storyHeight,
    borderRadius: 0,
  };

  ctx.save();
  ctx.fillStyle = theme.storyBackground;
  ctx.fillRect(storyRect.x, storyRect.y, storyRect.width, storyRect.height);

  // Thick crimson left accent bar
  const barWidth = Math.max(10, Math.round(cardRect.width * 0.0075));
  ctx.fillStyle = theme.accentPrimary;
  ctx.fillRect(storyRect.x, storyRect.y, barWidth, storyRect.height);

  // Story box heading ("THE RECOGNITION STORY")
  const storyContentX = storyRect.x + barWidth + 28;
  const storyContentW = Math.max(100, storyRect.width - barWidth - 56);
  const headingSize = Math.round(Math.min(30, Math.max(20, storyRect.height * 0.088)));
  const headingY = storyRect.y + Math.max(38, storyRect.height * 0.14);

  ctx.font = `700 ${headingSize}px "${theme.fontFamily}", system-ui, sans-serif`;
  ctx.fillStyle = theme.accentPrimary;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(theme.storyHeading, storyContentX + storyContentW / 2, headingY);

  // Centered italic quoted recognition story
  const rawStory = subject.story.trim();
  const quotedStory =
    rawStory.startsWith('“') || rawStory.startsWith('"')
      ? rawStory
      : `“${rawStory}”`;

  const quoteAreaTop = headingY + headingSize * 0.95;
  const quoteAreaHeight = Math.max(60, storyRect.y + storyRect.height - quoteAreaTop - 26);

  const storyLayout = fitTextToBox(
    quotedStory,
    storyContentW,
    quoteAreaHeight,
    {
      family: theme.fontFamily,
      weight: 400,
      style: 'italic',
      maxSizePx: Math.round(Math.min(31, Math.max(22, storyRect.height * 0.095))),
      minSizePx: 16,
      lineHeight: 1.38,
      color: theme.storyTextColor,
    },
    6,
    'shrink-then-ellipsis',
    (sample, px) => {
      ctx.font = `italic 400 ${px}px "${theme.fontFamily}", system-ui, sans-serif`;
      return ctx.measureText(sample).width;
    },
  );

  ctx.font = `italic 400 ${storyLayout.fontSizePx}px "${theme.fontFamily}", system-ui, sans-serif`;
  ctx.fillStyle = theme.storyTextColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const totalTextH = storyLayout.lines.length * storyLayout.lineHeightPx;
  const firstLineY = quoteAreaTop + (quoteAreaHeight - totalTextH) / 2 + storyLayout.lineHeightPx / 2;

  storyLayout.lines.forEach((line, idx) => {
    ctx.fillText(line, storyContentX + storyContentW / 2, firstLineY + idx * storyLayout.lineHeightPx);
  });

  ctx.restore();
  ctx.restore();
}

export function renderCardSlide(
  ctx: CanvasRenderingContext2D,
  data: NormalizedRecognitionData,
  pkg: LoadedTemplatePackage,
  slideSpec: RenderedSlideSpec,
): void {
  const { width, height } = pkg.manifest.canvas;
  const theme = pkg.manifest.cardTheme;
  if (!theme) {
    throw new Error(`Template "${pkg.manifest.id}" is missing cardTheme configuration.`);
  }

  if (slideSpec.kind === 'winner-card') {
    if (!data.winner) {
      throw new Error('Cannot render winner slide without a selected winner.');
    }

    drawCelebrationBackdrop(ctx, width, height, theme);
    drawWinnerBanner(ctx, width, height, theme, data.recognitionPeriod);

    const winnerCardRect = denormalizeRect(theme.winnerBanner.cardRect, width, height);
    drawSpotlightCard(
      ctx,
      winnerCardRect,
      theme,
      {
        name: data.winner.name,
        photo: data.winner.photo,
        location: data.winner.location,
        recognizedFor: data.winner.category,
        story: data.winner.summary,
      },
      {
        borderColor: theme.winnerBanner.cardBorderColor,
        borderWidth: 3,
        showPeriodBadge: false,
      },
    );
    return;
  }

  // Standard nominee spotlight card slide
  const nominee =
    slideSpec.nomineeIndex !== undefined ? data.nominees[slideSpec.nomineeIndex] : undefined;
  if (!nominee) {
    throw new Error(`Nominee index ${String(slideSpec.nomineeIndex)} not found.`);
  }

  ctx.fillStyle = theme.slideBackdrop;
  ctx.fillRect(0, 0, width, height);

  const cardRect = denormalizeRect(theme.cardRect, width, height);
  drawSpotlightCard(
    ctx,
    cardRect,
    theme,
    {
      name: nominee.name,
      photo: nominee.photo,
      location: nominee.location,
      recognizedFor: nominee.recognizedFor,
      story: nominee.story,
    },
    {
      period: data.recognitionPeriod,
      showPeriodBadge: true,
    },
  );
}
