export type ViewportPlayLayout = 'desktop' | 'mobile-landscape' | 'mobile-portrait';

export interface ViewportMetricsInput {
  width: number;
  height: number;
  coarsePointer?: boolean;
}

export function classifyViewportLayout(input: ViewportMetricsInput): ViewportPlayLayout {
  const width = Math.max(0, Number(input.width) || 0);
  const height = Math.max(0, Number(input.height) || 0);
  const coarsePointer = Boolean(input.coarsePointer);

  if (width === 0 || height === 0) {
    return 'desktop';
  }

  if (width > height) {
    if (height <= 560 || width < 1024 || (coarsePointer && width < 1180)) {
      return 'mobile-landscape';
    }
    return 'desktop';
  }

  if (width < 1024) {
    return 'mobile-portrait';
  }
  return 'desktop';
}

export interface CanvasFitInput {
  containerWidth: number;
  containerHeight: number;
  logicalWidth: number;
  logicalHeight: number;
  layoutMode: ViewportPlayLayout;
}

export interface CanvasFitResult {
  drawWidth: number;
  drawHeight: number;
  chutePlacement: 'right' | 'bottom';
  reserveRight: number;
  reserveBottom: number;
}

export function computeCanvasFitDimensions(input: CanvasFitInput): CanvasFitResult {
  const cw = Math.max(160, Math.floor(input.containerWidth));
  const ch = Math.max(110, Math.floor(input.containerHeight));
  const aspect = input.logicalWidth / Math.max(1, input.logicalHeight);

  const chutePlacement: 'right' | 'bottom' =
    input.layoutMode === 'mobile-portrait' || cw < 480 ? 'bottom' : 'right';

  const reserveRight =
    chutePlacement === 'right' ? (input.layoutMode === 'mobile-landscape' ? 28 : 36) : 0;
  const reserveBottom =
    chutePlacement === 'bottom' ? 26 : input.layoutMode === 'mobile-landscape' ? 2 : 4;

  const availW = Math.max(140, cw - reserveRight);
  const availH = Math.max(100, ch - reserveBottom);

  let drawW = availW;
  let drawH = availW / aspect;
  if (drawH > availH) {
    drawH = availH;
    drawW = availH * aspect;
  }

  return {
    drawWidth: Math.max(140, Math.floor(drawW)),
    drawHeight: Math.max(88, Math.floor(drawH)),
    chutePlacement,
    reserveRight,
    reserveBottom,
  };
}

export interface CenteredTableHudInput {
  containerWidth: number;
  tableLeft: number;
  tableWidth: number;
  leftEdgeWidth: number;
  rightEdgeWidth: number;
  layoutMode: ViewportPlayLayout;
  is2v2?: boolean;
}

export interface CenteredTableHudGeometry {
  barWidth: number;
  leftSpacer: number;
  barCenterX: number;
  tableCenterX: number;
  clamped: boolean;
}

export function computeCenteredTableHudGeometry(
  input: CenteredTableHudInput,
): CenteredTableHudGeometry {
  const containerWidth = Math.max(320, Math.round(input.containerWidth || 0));
  const tableWidth = Math.max(
    180,
    Math.round(input.tableWidth > 0 ? input.tableWidth : containerWidth * 0.78),
  );
  const tableLeft =
    input.tableWidth > 0
      ? Math.max(0, input.tableLeft)
      : Math.max(0, (containerWidth - tableWidth) / 2);
  const tableCenterX = Math.round(tableLeft + tableWidth / 2);

  if (input.layoutMode === 'mobile-portrait') {
    const barWidth = Math.max(260, Math.min(containerWidth - 16, tableWidth));
    const barLeft = Math.max(
      8,
      Math.min(containerWidth - barWidth - 8, Math.round(tableCenterX - barWidth / 2)),
    );
    return {
      barWidth,
      leftSpacer: barLeft,
      barCenterX: Math.round(barLeft + barWidth / 2),
      tableCenterX,
      clamped: Math.abs(barLeft + barWidth / 2 - tableCenterX) > 2,
    };
  }

  const edgeGap = input.layoutMode === 'mobile-landscape' ? 8 : 14;
  const leftEnd = Math.max(0, Math.round(input.leftEdgeWidth)) + edgeGap;
  const rightStart = containerWidth - Math.max(0, Math.round(input.rightEdgeWidth)) - edgeGap;
  const availableWidth = Math.max(260, rightStart - leftEnd);

  let desiredWidth: number;
  if (input.layoutMode === 'desktop') {
    const ratio = input.is2v2 ? 0.58 : 0.54;
    const minDesktop = input.is2v2 ? 580 : 520;
    const maxDesktop = input.is2v2 ? 750 : 720;
    desiredWidth = Math.max(minDesktop, Math.min(maxDesktop, Math.round(tableWidth * ratio)));
  } else {
    const ratio = input.is2v2 ? 0.96 : 0.92;
    const maxMobile = input.is2v2 ? 660 : 620;
    desiredWidth = Math.min(maxMobile, Math.round(tableWidth * ratio));
  }

  const barWidth = Math.max(260, Math.min(availableWidth, tableWidth, desiredWidth));
  const halfBar = barWidth / 2;
  const minCenter = leftEnd + halfBar;
  const maxCenter = rightStart - halfBar;

  let barCenterX = tableCenterX;
  let clamped = false;
  if (minCenter <= maxCenter) {
    if (barCenterX < minCenter) {
      barCenterX = minCenter;
      clamped = true;
    } else if (barCenterX > maxCenter) {
      barCenterX = maxCenter;
      clamped = true;
    }
  } else {
    barCenterX = (leftEnd + rightStart) / 2;
    clamped = true;
  }

  const barLeft = Math.round(barCenterX - halfBar);
  const leftSpacer = Math.max(0, barLeft - leftEnd);

  return {
    barWidth,
    leftSpacer,
    barCenterX: Math.round(leftEnd + leftSpacer + halfBar),
    tableCenterX,
    clamped,
  };
}

