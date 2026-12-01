import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyViewportLayout, computeCanvasFitDimensions } from './viewportLayout.ts';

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
