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
