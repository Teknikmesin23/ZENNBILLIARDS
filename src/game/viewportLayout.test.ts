import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyViewportLayout,
  computeCanvasFitDimensions,
  computeCenteredTableHudGeometry,
} from './viewportLayout.ts';

test('classifyViewportLayout detects mobile-landscape across common Android and iPhone landscape sizes', () => {
  assert.equal(classifyViewportLayout({ width: 844, height: 390, coarsePointer: true }), 'mobile-landscape');
  assert.equal(classifyViewportLayout({ width: 915, height: 412, coarsePointer: true }), 'mobile-landscape');
  assert.equal(classifyViewportLayout({ width: 667, height: 375, coarsePointer: true }), 'mobile-landscape');
  assert.equal(classifyViewportLayout({ width: 896, height: 414, coarsePointer: false }), 'mobile-landscape');
  assert.equal(classifyViewportLayout({ width: 1080, height: 500, coarsePointer: true }), 'mobile-landscape');
});

test('classifyViewportLayout detects mobile-portrait for phones in vertical orientation', () => {
  assert.equal(classifyViewportLayout({ width: 390, height: 844, coarsePointer: true }), 'mobile-portrait');
  assert.equal(classifyViewportLayout({ width: 375, height: 667, coarsePointer: true }), 'mobile-portrait');
  assert.equal(classifyViewportLayout({ width: 412, height: 915, coarsePointer: false }), 'mobile-portrait');
});

test('classifyViewportLayout preserves desktop layout for standard laptop and desktop screens', () => {
  assert.equal(classifyViewportLayout({ width: 1440, height: 900, coarsePointer: false }), 'desktop');
  assert.equal(classifyViewportLayout({ width: 1280, height: 720, coarsePointer: false }), 'desktop');
  assert.equal(classifyViewportLayout({ width: 1024, height: 768, coarsePointer: false }), 'desktop');
});

test('computeCanvasFitDimensions maximizes table size while strictly preserving logical aspect ratio', () => {
  const LOGICAL_W = 1028;
  const LOGICAL_H = 578;
  const expectedAspect = LOGICAL_W / LOGICAL_H;

  const landscapeFit = computeCanvasFitDimensions({
    containerWidth: 700,
    containerHeight: 332,
    logicalWidth: LOGICAL_W,
    logicalHeight: LOGICAL_H,
    layoutMode: 'mobile-landscape',
  });
  assert.equal(landscapeFit.chutePlacement, 'right');
  assert.ok(landscapeFit.drawWidth + landscapeFit.reserveRight <= 700);
  assert.ok(landscapeFit.drawHeight + landscapeFit.reserveBottom <= 332);
  assert.ok(Math.abs(landscapeFit.drawWidth / landscapeFit.drawHeight - expectedAspect) < 0.03);
  assert.ok(landscapeFit.drawWidth >= 560, 'landscape table should maximize width');

  const portraitFit = computeCanvasFitDimensions({
    containerWidth: 382,
    containerHeight: 340,
    logicalWidth: LOGICAL_W,
    logicalHeight: LOGICAL_H,
    layoutMode: 'mobile-portrait',
  });
  assert.equal(portraitFit.chutePlacement, 'bottom');
  assert.ok(portraitFit.drawWidth <= 382);
  assert.ok(portraitFit.drawHeight + portraitFit.reserveBottom <= 340);
  assert.ok(Math.abs(portraitFit.drawWidth / portraitFit.drawHeight - expectedAspect) < 0.03);
});

test('computeCenteredTableHudGeometry aligns HUD axis with table center on 1440x900, 1920x1080, 844x390, and 932x430', () => {
  const desktop1440 = computeCenteredTableHudGeometry({
    containerWidth: 1440,
    tableLeft: 76,
    tableWidth: 1260,
    leftEdgeWidth: 56,
    rightEdgeWidth: 330,
    layoutMode: 'desktop',
  });
  assert.equal(desktop1440.clamped, false);
  assert.ok(Math.abs(desktop1440.barCenterX - desktop1440.tableCenterX) <= 1);
  assert.ok(desktop1440.barWidth <= 760 && desktop1440.barWidth >= 600);

  const desktop1440_2v2 = computeCenteredTableHudGeometry({
    containerWidth: 1440,
    tableLeft: 76,
    tableWidth: 1260,
    leftEdgeWidth: 56,
    rightEdgeWidth: 330,
    layoutMode: 'desktop',
    is2v2: true,
  });
  assert.equal(desktop1440_2v2.clamped, false);
  assert.ok(Math.abs(desktop1440_2v2.barCenterX - desktop1440_2v2.tableCenterX) <= 1);

  const desktop1920 = computeCenteredTableHudGeometry({
    containerWidth: 1920,
    tableLeft: 140,
    tableWidth: 1612,
    leftEdgeWidth: 56,
    rightEdgeWidth: 330,
    layoutMode: 'desktop',
    is2v2: true,
  });
  assert.equal(desktop1920.clamped, false);
  assert.ok(Math.abs(desktop1920.barCenterX - desktop1920.tableCenterX) <= 1);
  assert.ok(desktop1920.barWidth <= 750 && desktop1920.barWidth >= 680);

  const mobile844 = computeCenteredTableHudGeometry({
    containerWidth: 844,
    tableLeft: 112,
    tableWidth: 603,
    leftEdgeWidth: 40,
    rightEdgeWidth: 124,
    layoutMode: 'mobile-landscape',
  });
  assert.equal(mobile844.clamped, false);
  assert.ok(Math.abs(mobile844.barCenterX - mobile844.tableCenterX) <= 1);
  assert.ok(mobile844.barWidth <= 603);

  const mobile932 = computeCenteredTableHudGeometry({
    containerWidth: 932,
    tableLeft: 121,
    tableWidth: 672,
    leftEdgeWidth: 40,
    rightEdgeWidth: 124,
    layoutMode: 'mobile-landscape',
  });
  assert.equal(mobile932.clamped, false);
  assert.ok(Math.abs(mobile932.barCenterX - mobile932.tableCenterX) <= 1);

  const portrait390 = computeCenteredTableHudGeometry({
    containerWidth: 390,
    tableLeft: 8,
    tableWidth: 374,
    leftEdgeWidth: 40,
    rightEdgeWidth: 124,
    layoutMode: 'mobile-portrait',
  });
  assert.equal(portrait390.barWidth, 374);
  assert.ok(Math.abs(portrait390.barCenterX - portrait390.tableCenterX) <= 1);
});

