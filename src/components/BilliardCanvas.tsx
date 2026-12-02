import React, { useEffect, useRef, useState } from 'react';
import {
  BALL_COLORS,
  BALL_RADIUS,
  getEffectiveCueStats,
  HEADSTRING_X,
  POCKETS,
  SHOP_CATALOG,
  TABLE_HEIGHT,
  TABLE_WIDTH,
} from '../game/constants.ts';
import { computeAimPrediction, findSafeCueBallSpot, isValidCueBallPlacement } from '../game/physics.ts';
import type { BallState, BallSuit, GameVariant, PhysicsEvent, UserSettings } from '../game/types.ts';
import { computeCanvasFitDimensions, type ViewportPlayLayout } from '../game/viewportLayout.ts';

const RAIL_PAD = 64;
const LOGICAL_W = TABLE_WIDTH + RAIL_PAD * 2;
const LOGICAL_H = TABLE_HEIGHT + RAIL_PAD * 2;

function lerpAngle(current: number, target: number, factor: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * factor;
}

interface Particle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
}

export interface BilliardCanvasProps {
  ballsRef: React.MutableRefObject<BallState[]>;
  pendingEventsRef: React.MutableRefObject<PhysicsEvent[]>;
  aimAngle: number;
  onAimChange: (angle: number) => void;
  power: number;
  spinX: number;
  spinY: number;
  canShoot: boolean;
  isSimulating: boolean;
  ballInHand: boolean;
  headstringOnly: boolean;
  currentGroup: BallSuit;
  isBreakShot: boolean;
  gameVariant?: GameVariant;
  targetBallNumber?: number | null;
  showAiAimGuide?: boolean;
  aiTargetBallId?: number | null;
  isBotTurn?: boolean;
  isOpponentTurn?: boolean;
  opponentAimAngle?: number;
  opponentAimPower?: number;
  opponentCueId?: string;
  opponentSpinX?: number;
  opponentSpinY?: number;
  opponentStrikeSeq?: number;
  equippedCueId: string;
  equippedTableId: string;
  equippedEffectId: string;
  settings: UserSettings;
  onPlaceCueBall: (x: number, y: number) => void;
  onCueBallDrag?: (x: number, y: number) => void;
  strikeFlashRef: React.MutableRefObject<number>;
  currentTurnLabel: string;
  phaseLabel: string;
  pocketedObjectBalls?: number[];
  isRanked?: boolean;
  layoutMode?: ViewportPlayLayout;
  onTableBoundsChange?: (bounds: { left: number; top: number; width: number; height: number }) => void;
}

export const BilliardCanvas: React.FC<BilliardCanvasProps> = ({
  ballsRef,
  pendingEventsRef,
  aimAngle,
  onAimChange,
  power,
  spinX,
  spinY,
  canShoot,
  isSimulating,
  ballInHand,
  headstringOnly,
  currentGroup,
  isBreakShot,
  gameVariant = '8ball',
  targetBallNumber = null,
  showAiAimGuide = false,
  aiTargetBallId = null,
  isBotTurn = false,
  isOpponentTurn = false,
  opponentAimAngle = 0,
  opponentAimPower = 0,
  opponentCueId,
  opponentSpinX = 0,
  opponentSpinY = 0,
  opponentStrikeSeq = 0,
  equippedCueId,
  equippedTableId,
  equippedEffectId,
  settings,
  onPlaceCueBall,
  onCueBallDrag,
  strikeFlashRef,
  currentTurnLabel,
  phaseLabel,
  pocketedObjectBalls = [],
  isRanked = false,
  layoutMode = 'desktop',
  onTableBoundsChange,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const chuteRef = useRef<HTMLDivElement>(null);
  const feltPatternRef = useRef<CanvasPattern | null>(null);
  const feltPatternTableIdRef = useRef<string>('');
  const tableCacheCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const tableCacheKeyRef = useRef<string>('');
  const ctxRef = useRef<{
    canvas: HTMLCanvasElement | null;
    hdr: boolean;
    ctx: CanvasRenderingContext2D | null;
  }>({ canvas: null, hdr: false, ctx: null });
  const ballShadeSpriteRef = useRef<HTMLCanvasElement | null>(null);
  const prefersReducedMotionRef = useRef<boolean>(false);
  const lastRenderSigRef = useRef<string>('');
  const kickRenderRef = useRef<() => void>(() => {});
  const prevPocketedRef = useRef<number[]>([]);
  const [recentReturnedBalls, setRecentReturnedBalls] = useState<number[]>([]);

  const oppVisualRef = useRef({
    angle: opponentAimAngle,
    power: 0,
    strikeFlash: 0,
    lastStrikeSeq: opponentStrikeSeq,
  });

  useEffect(() => {
    if (opponentStrikeSeq > oppVisualRef.current.lastStrikeSeq) {
      oppVisualRef.current.lastStrikeSeq = opponentStrikeSeq;
      oppVisualRef.current.strikeFlash = 1;
    }
  }, [opponentStrikeSeq]);

  const propsRef = useRef({
    aimAngle,
    power,
    spinX,
    spinY,
    canShoot,
    isSimulating,
    ballInHand,
    headstringOnly,
    currentGroup,
    isBreakShot,
    gameVariant,
    targetBallNumber,
    showAiAimGuide,
    aiTargetBallId,
    isBotTurn,
    isOpponentTurn,
    opponentAimAngle,
    opponentAimPower,
    opponentCueId,
    opponentSpinX,
    opponentSpinY,
    equippedCueId,
    equippedTableId,
    equippedEffectId,
    isRanked,
    layoutMode,
    settings,
    onAimChange,
    onPlaceCueBall,
    onCueBallDrag,
    onTableBoundsChange,
  });
  propsRef.current = {
    aimAngle,
    power,
    spinX,
    spinY,
    canShoot,
    isSimulating,
    ballInHand,
    headstringOnly,
    currentGroup,
    isBreakShot,
    gameVariant,
    targetBallNumber,
    showAiAimGuide,
    aiTargetBallId,
    isBotTurn,
    isOpponentTurn,
    opponentAimAngle,
    opponentAimPower,
    opponentCueId,
    opponentSpinX,
    opponentSpinY,
    equippedCueId,
    equippedTableId,
    equippedEffectId,
    isRanked,
    layoutMode,
    settings,
    onAimChange,
    onPlaceCueBall,
    onCueBallDrag,
    onTableBoundsChange,
  };

  // Pooled zero-GC particle ring buffer
  const particlesRef = useRef<Particle[]>(
    Array.from({ length: 140 }, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      life: 0,
      maxLife: 0.4,
      size: 2,
      color: '#ffffff',
    })),
  );
  const particleCursorRef = useRef(0);

  // Smooth non-jumping pointer drag state
  const dragStateRef = useRef<{
    mode: 'none' | 'aim' | 'place_cue';
    pointerId: number | null;
    lastAngle: number;
    startClientX: number;
    startClientY: number;
    movedDist: number;
    cueCandidateX: number;
    cueCandidateY: number;
    cueCandidateValid: boolean;
    lastValidCueX: number;
    lastValidCueY: number;
  }>({
    mode: 'none',
    pointerId: null,
    lastAngle: 0,
    startClientX: 0,
    startClientY: 0,
    movedDist: 0,
    cueCandidateX: HEADSTRING_X - 40,
    cueCandidateY: TABLE_HEIGHT / 2,
    cueCandidateValid: true,
    lastValidCueX: HEADSTRING_X - 40,
    lastValidCueY: TABLE_HEIGHT / 2,
  });

  useEffect(() => {
    if (!canShoot || isSimulating) {
      dragStateRef.current.mode = 'none';
      dragStateRef.current.pointerId = null;
    }
  }, [canShoot, isSimulating]);

  const screenToTable = (clientX: number, clientY: number): { tx: number; ty: number } => {
    const canvas = canvasRef.current;
    if (!canvas) return { tx: TABLE_WIDTH / 2, ty: TABLE_HEIGHT / 2 };
    const rect = canvas.getBoundingClientRect();
    const lx = ((clientX - rect.left) / Math.max(1, rect.width)) * LOGICAL_W;
    const ly = ((clientY - rect.top) / Math.max(1, rect.height)) * LOGICAL_H;
    return { tx: lx - RAIL_PAD, ty: ly - RAIL_PAD };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = propsRef.current;
    if (!p.canShoot || p.isSimulating) return;
    if (dragStateRef.current.pointerId !== null) return;

    const { tx, ty } = screenToTable(e.clientX, e.clientY);
    const cue = ballsRef.current.find((b) => b.id === 0);
    if (!cue) return;

    if (p.ballInHand && cue.pocketed) {
      const safe = findSafeCueBallSpot(ballsRef.current, p.headstringOnly);
      cue.x = safe.x;
      cue.y = safe.y;
      cue.vx = 0;
      cue.vy = 0;
      cue.pocketed = false;
      cue.pocketAnimProgress = 0;
      cue.pocketedInPocketId = null;
    }

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer capture unavailability
    }
    const distToCue = Math.hypot(tx - cue.x, ty - cue.y);
    const grabRadius = e.pointerType === 'touch' ? BALL_RADIUS * 5.2 : BALL_RADIUS * 4.4;

    if (p.ballInHand && distToCue <= grabRadius) {
      const safeCurrent = isValidCueBallPlacement(ballsRef.current, cue.x, cue.y, p.headstringOnly)
        ? { x: cue.x, y: cue.y }
        : findSafeCueBallSpot(ballsRef.current, p.headstringOnly);
      cue.x = safeCurrent.x;
      cue.y = safeCurrent.y;
      dragStateRef.current = {
        mode: 'place_cue',
        pointerId: e.pointerId,
        lastAngle: p.aimAngle,
        startClientX: e.clientX,
        startClientY: e.clientY,
        movedDist: 0,
        cueCandidateX: safeCurrent.x,
        cueCandidateY: safeCurrent.y,
        cueCandidateValid: true,
        lastValidCueX: safeCurrent.x,
        lastValidCueY: safeCurrent.y,
      };
    } else {
      const startPointerAngle = Math.atan2(ty - cue.y, tx - cue.x);
      dragStateRef.current = {
        mode: 'aim',
        pointerId: e.pointerId,
        lastAngle: startPointerAngle,
        startClientX: e.clientX,
        startClientY: e.clientY,
        movedDist: 0,
        cueCandidateX: cue.x,
        cueCandidateY: cue.y,
        cueCandidateValid: true,
        lastValidCueX: cue.x,
        lastValidCueY: cue.y,
      };
    }
    kickRenderRef.current();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ds = dragStateRef.current;
    if (ds.mode === 'none' || ds.pointerId !== e.pointerId) return;

    const p = propsRef.current;
    const { tx, ty } = screenToTable(e.clientX, e.clientY);
    const cue = ballsRef.current.find((b) => b.id === 0);
    if (!cue) return;

    ds.movedDist = Math.max(
      ds.movedDist,
      Math.hypot(e.clientX - ds.startClientX, e.clientY - ds.startClientY),
    );

    if (ds.mode === 'place_cue') {
      const maxX = p.headstringOnly ? HEADSTRING_X : TABLE_WIDTH - BALL_RADIUS - 2;
      const cx = Math.max(BALL_RADIUS + 2, Math.min(maxX, tx));
      const cy = Math.max(BALL_RADIUS + 2, Math.min(TABLE_HEIGHT - BALL_RADIUS - 2, ty));
      const valid = isValidCueBallPlacement(ballsRef.current, cx, cy, p.headstringOnly);
      ds.cueCandidateX = cx;
      ds.cueCandidateY = cy;
      ds.cueCandidateValid = valid;
      if (valid) {
        cue.x = cx;
        cue.y = cy;
        cue.pocketed = false;
        cue.pocketAnimProgress = 0;
        ds.lastValidCueX = cx;
        ds.lastValidCueY = cy;
        p.onCueBallDrag?.(cx, cy);
      }
    } else if (ds.mode === 'aim') {
      const nextPointerAngle = Math.atan2(ty - cue.y, tx - cue.x);
      let delta = nextPointerAngle - ds.lastAngle;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      ds.lastAngle = nextPointerAngle;

      // Radius-leverage precision rotation (farther pointer drag = smoother precision; Shift = 0.20x micro-aim)
      const distFromCue = Math.hypot(tx - cue.x, ty - cue.y);
      const radiusFactor = distFromCue > 220 ? 0.62 : 0.82;
      const sens = Math.max(0.3, Math.min(2.2, p.settings.sensitivity));
      const fineFactor = e.shiftKey ? 0.2 : radiusFactor;
      p.onAimChange(p.aimAngle + delta * sens * fineFactor);
    }
    kickRenderRef.current();
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const p = propsRef.current;
    if (!p.canShoot || p.isSimulating) return;
    const sens = Math.max(0.3, Math.min(2.2, p.settings.sensitivity));
    const step = (e.deltaY > 0 ? 1 : -1) * (e.shiftKey ? 0.0012 : 0.0032) * sens;
    p.onAimChange(p.aimAngle + step);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ds = dragStateRef.current;
    if (ds.pointerId !== e.pointerId) return;

    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore already released capture
    }

    const p = propsRef.current;
    if (ds.mode === 'place_cue') {
      const cue = ballsRef.current.find((b) => b.id === 0);
      if (cue) {
        if (!isValidCueBallPlacement(ballsRef.current, cue.x, cue.y, p.headstringOnly)) {
          cue.x = ds.lastValidCueX;
          cue.y = ds.lastValidCueY;
        }
        cue.pocketed = false;
        cue.pocketAnimProgress = 0;
        p.onPlaceCueBall(cue.x, cue.y);
      }
    } else if (ds.mode === 'aim' && ds.movedDist < 6) {
      // Quick stationary tap aims directly toward the tapped spot
      const { tx, ty } = screenToTable(e.clientX, e.clientY);
      const cue = ballsRef.current.find((b) => b.id === 0);
      if (cue && Math.hypot(tx - cue.x, ty - cue.y) > BALL_RADIUS * 1.8) {
        p.onAimChange(Math.atan2(ty - cue.y, tx - cue.x));
      }
    }

    dragStateRef.current.mode = 'none';
    dragStateRef.current.pointerId = null;
    kickRenderRef.current();
  };

  // ResizeObserver + orientation/fullscreen listeners for crisp aspect-locked DPR sizing
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    let boundsRafId = 0;
    const emitBounds = () => {
      if (boundsRafId) cancelAnimationFrame(boundsRafId);
      boundsRafId = requestAnimationFrame(() => {
        boundsRafId = 0;
        const rect = canvas.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          propsRef.current.onTableBoundsChange?.({
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
          });
        }
      });
    };

    const updateSize = () => {
      const cw = container.clientWidth;
      const ch = container.clientHeight;
      if (cw <= 0 || ch <= 0) return;
      const fit = computeCanvasFitDimensions({
        containerWidth: cw,
        containerHeight: ch,
        logicalWidth: LOGICAL_W,
        logicalHeight: LOGICAL_H,
        layoutMode: propsRef.current.layoutMode,
      });
      const drawW = fit.drawWidth;
      const drawH = fit.drawHeight;
      const isCompactViewport = propsRef.current.layoutMode !== 'desktop';
      const maxDpr =
        propsRef.current.settings.graphicsQuality === 'low'
          ? 1
          : isCompactViewport
            ? 1.5
            : 2;
      const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
      const nextW = Math.max(1, Math.floor(drawW * dpr));
      const nextH = Math.max(1, Math.floor(drawH * dpr));
      const nextStyleW = `${drawW}px`;
      const nextStyleH = `${drawH}px`;
      if (canvas.style.width !== nextStyleW) canvas.style.width = nextStyleW;
      if (canvas.style.height !== nextStyleH) canvas.style.height = nextStyleH;
      if (chuteRef.current) {
        if (fit.chutePlacement === 'right') {
          chuteRef.current.style.width = '';
          chuteRef.current.style.height = `${Math.max(110, Math.floor(drawH * 0.78))}px`;
        } else {
          chuteRef.current.style.height = '';
          chuteRef.current.style.width = `${Math.min(Math.floor(drawW - 8), Math.max(150, Math.floor(drawW * 0.82)))}px`;
        }
      }
      if (canvas.width !== nextW || canvas.height !== nextH) {
        canvas.width = nextW;
        canvas.height = nextH;
        lastRenderSigRef.current = '';
      }
      kickRenderRef.current();
      emitBounds();
    };

    let delayedTimer: number | null = null;
    const delayedUpdate = () => {
      updateSize();
      if (delayedTimer !== null) window.clearTimeout(delayedTimer);
      delayedTimer = window.setTimeout(updateSize, 140);
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(container);
    window.addEventListener('resize', updateSize);
    window.addEventListener('orientationchange', delayedUpdate);
    document.addEventListener('fullscreenchange', delayedUpdate);
    document.addEventListener('webkitfullscreenchange', delayedUpdate);
    return () => {
      if (boundsRafId) cancelAnimationFrame(boundsRafId);
      if (delayedTimer !== null) window.clearTimeout(delayedTimer);
      ro.disconnect();
      window.removeEventListener('resize', updateSize);
      window.removeEventListener('orientationchange', delayedUpdate);
      document.removeEventListener('fullscreenchange', delayedUpdate);
      document.removeEventListener('webkitfullscreenchange', delayedUpdate);
    };
  }, [layoutMode]);

  // Track prefers-reduced-motion cleanly
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    prefersReducedMotionRef.current = mq.matches;
    const onChange = (ev: MediaQueryListEvent) => {
      prefersReducedMotionRef.current = ev.matches;
    };
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  // Main 60fps Canvas Render Loop
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();

    const spawnBurst = (x: number, y: number, count: number, color: string, speedScale = 1) => {
      if (prefersReducedMotionRef.current) return;
      const pool = particlesRef.current;
      for (let i = 0; i < count; i++) {
        const pt = pool[particleCursorRef.current];
        particleCursorRef.current = (particleCursorRef.current + 1) % pool.length;
        const a = Math.random() * Math.PI * 2;
        const sp = (25 + Math.random() * 95) * speedScale;
        pt.active = true;
        pt.x = x;
        pt.y = y;
        pt.vx = Math.cos(a) * sp;
        pt.vy = Math.sin(a) * sp;
        pt.life = 0;
        pt.maxLife = 0.25 + Math.random() * 0.25;
        pt.size = 1.6 + Math.random() * 2.4;
        pt.color = color;
      }
    };

    const getFeltPattern = (ctx: CanvasRenderingContext2D, tableId: string, baseColor: string) => {
      if (feltPatternRef.current && feltPatternTableIdRef.current === tableId) {
        return feltPatternRef.current;
      }
      const tile = document.createElement('canvas');
      tile.width = 48;
      tile.height = 48;
      const tctx = tile.getContext('2d');
      if (tctx) {
        tctx.fillStyle = baseColor;
        tctx.fillRect(0, 0, 48, 48);
        for (let y = 0; y < 48; y += 2) {
          for (let x = 0; x < 48; x += 2) {
            const noise = ((x * 37 + y * 17) % 13) - 6;
            tctx.fillStyle = noise > 0 ? 'rgba(255,255,255,0.022)' : 'rgba(0,0,0,0.028)';
            tctx.fillRect(x, y, 1, 1);
          }
        }
        feltPatternRef.current = ctx.createPattern(tile, 'repeat');
        feltPatternTableIdRef.current = tableId;
      }
      return feltPatternRef.current;
    };

    const render = (now: number) => {
      rafId = 0;
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const canvas = canvasRef.current;
      if (!canvas) return;
      const wantHdr = propsRef.current.settings.graphicsQuality === 'high';
      if (
        ctxRef.current.canvas !== canvas ||
        ctxRef.current.hdr !== wantHdr ||
        !ctxRef.current.ctx
      ) {
        let nextCtx: CanvasRenderingContext2D | null = null;
        if (wantHdr) {
          try {
            nextCtx = canvas.getContext('2d', { colorSpace: 'display-p3' } as CanvasRenderingContext2DSettings);
          } catch {
            nextCtx = null;
          }
        }
        if (!nextCtx) {
          nextCtx = canvas.getContext('2d');
        }
        ctxRef.current = { canvas, hdr: wantHdr, ctx: nextCtx };
      }
      const ctx = ctxRef.current.ctx;
      if (!ctx) return;

      const p = propsRef.current;
      const tableItem =
        SHOP_CATALOG.find((i) => i.id === p.equippedTableId) ||
        SHOP_CATALOG.find((i) => i.id === 'table_tournament_blue')!;
      const cueItem = SHOP_CATALOG.find((i) => i.id === p.equippedCueId) || SHOP_CATALOG[0];
      const effectItem =
        SHOP_CATALOG.find((i) => i.id === p.equippedEffectId) ||
        SHOP_CATALOG.find((i) => i.id === 'effect_classic')!;
      const highQuality = p.settings.graphicsQuality !== 'low';

      let ballHash = 0;
      let hasPocketAnim = false;
      for (const b of ballsRef.current) {
        ballHash += b.x * 1.13 + b.y * 2.71 + (b.pocketed ? 777 : 0);
        if (b.pocketed && b.pocketAnimProgress < 1) {
          hasPocketAnim = true;
        }
      }
      const hasParticles = particlesRef.current.some((pt) => pt.active);
      const hasPending = pendingEventsRef.current.length > 0;
      const isIdle =
        !p.isSimulating &&
        !hasParticles &&
        !hasPending &&
        !hasPocketAnim &&
        strikeFlashRef.current === 0 &&
        dragStateRef.current.mode === 'none';
      const sig = `${canvas.width}x${canvas.height}|${tableItem.id}|${cueItem.id}|${effectItem.id}|${p.settings.graphicsQuality}|${p.settings.aimGuide || 'pro'}|${p.aimAngle.toFixed(4)}|${p.power.toFixed(3)}|${p.spinX.toFixed(2)}|${p.spinY.toFixed(2)}|${p.canShoot}|${p.showAiAimGuide}|${p.aiTargetBallId}|${p.isBotTurn}|${p.ballInHand}|${p.headstringOnly}|${p.currentGroup}|${p.isBreakShot}|${p.gameVariant}|${p.targetBallNumber}|${p.isRanked ? 1 : 0}|${ballHash.toFixed(2)}|${dragStateRef.current.mode}`;

      if (isIdle && sig === lastRenderSigRef.current) {
        return;
      }
      lastRenderSigRef.current = isIdle ? sig : '';

      while (pendingEventsRef.current.length > 0) {
        const ev = pendingEventsRef.current.shift()!;
        if (ev.type === 'cue') {
          spawnBurst(ev.x, ev.y, 12, effectItem.accentColor, 0.95);
        } else if (ev.type === 'ball' && ev.intensity > 0.35) {
          spawnBurst(ev.x, ev.y, 9, effectItem.primaryColor, ev.intensity);
        } else if (ev.type === 'pocket') {
          spawnBurst(ev.x, ev.y, 16, '#fbbf24', 1.2);
        }
      }

      if (strikeFlashRef.current > 0) {
        strikeFlashRef.current = Math.max(0, strikeFlashRef.current - dt * 5.2);
      }

      const scaleX = canvas.width / LOGICAL_W;
      const scaleY = canvas.height / LOGICAL_H;

      // Static Luxury Table Cabinet Cache
      const tableKey = `${canvas.width}x${canvas.height}|${tableItem.id}|${highQuality}`;
      if (!tableCacheCanvasRef.current) {
        tableCacheCanvasRef.current = document.createElement('canvas');
      }
      const cacheCanvas = tableCacheCanvasRef.current;
      if (
        tableCacheKeyRef.current !== tableKey ||
        cacheCanvas.width !== canvas.width ||
        cacheCanvas.height !== canvas.height
      ) {
        cacheCanvas.width = canvas.width;
        cacheCanvas.height = canvas.height;
        const cctx = cacheCanvas.getContext('2d');
        if (cctx) {
          cctx.save();
          cctx.scale(scaleX, scaleY);
          cctx.clearRect(0, 0, LOGICAL_W, LOGICAL_H);

          const railTone = tableItem.tableMeta?.railTone || tableItem.secondaryColor;
          const feltGlow = tableItem.tableMeta?.feltGlow || tableItem.primaryColor;
          const trimTone = tableItem.tableMeta?.trimTone || '#f8fafc';
          const tableTexture = tableItem.tableMeta?.texture || 'felt';
          const isLightSurface = tableTexture === 'marble';

          // 1. Deep 3D Beveled Outer Cabinet Frame & Mitered Hardwood/Carbon/Stone Apron
          cctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
          cctx.beginPath();
          cctx.roundRect(2, 6, LOGICAL_W - 4, LOGICAL_H - 4, 34);
          cctx.fill();

          const outerGrad = cctx.createLinearGradient(0, 0, LOGICAL_W, LOGICAL_H);
          outerGrad.addColorStop(0, railTone);
          outerGrad.addColorStop(0.28, tableItem.secondaryColor);
          outerGrad.addColorStop(0.65, railTone);
          outerGrad.addColorStop(1, tableItem.secondaryColor);
          cctx.fillStyle = outerGrad;
          cctx.beginPath();
          cctx.roundRect(4, 4, LOGICAL_W - 8, LOGICAL_H - 8, 32);
          cctx.fill();

          // Bespoke rail material textures (Walnut / Marble / Crystal / Carbon / Obsidian / Sapphire / Emerald)
          cctx.save();
          cctx.beginPath();
          cctx.roundRect(4, 4, LOGICAL_W - 8, LOGICAL_H - 8, 32);
          cctx.clip();

          // Subtle overhead architectural rail lighting gradient (top lighter, bottom deeper 3D lip)
          const railDepthGrad = cctx.createLinearGradient(0, 4, 0, LOGICAL_H - 4);
          railDepthGrad.addColorStop(0, 'rgba(255,255,255,0.14)');
          railDepthGrad.addColorStop(0.18, 'rgba(255,255,255,0.03)');
          railDepthGrad.addColorStop(0.84, 'rgba(0,0,0,0.05)');
          railDepthGrad.addColorStop(1, 'rgba(0,0,0,0.34)');
          cctx.fillStyle = railDepthGrad;
          cctx.fillRect(4, 4, LOGICAL_W - 8, LOGICAL_H - 8);

          if (tableTexture === 'walnut') {
            cctx.strokeStyle = 'rgba(26, 10, 4, 0.36)';
            cctx.lineWidth = 2;
            for (let gx = -120; gx < LOGICAL_W + 120; gx += 26) {
              cctx.beginPath();
              cctx.moveTo(gx, 0);
              cctx.bezierCurveTo(gx + 34, LOGICAL_H * 0.3, gx - 24, LOGICAL_H * 0.7, gx + 18, LOGICAL_H);
              cctx.stroke();
            }
          } else if (tableTexture === 'marble') {
            cctx.strokeStyle = 'rgba(100, 116, 139, 0.28)';
            cctx.lineWidth = 1.8;
            for (let mx = -40; mx < LOGICAL_W + 60; mx += 96) {
              cctx.beginPath();
              cctx.moveTo(mx, 0);
              cctx.quadraticCurveTo(mx + 48, LOGICAL_H * 0.45, mx - 20, LOGICAL_H);
              cctx.stroke();
            }
            cctx.strokeStyle = 'rgba(217, 119, 6, 0.22)';
            cctx.lineWidth = 1;
            for (let mx = 30; mx < LOGICAL_W; mx += 180) {
              cctx.beginPath();
              cctx.moveTo(mx, 0);
              cctx.quadraticCurveTo(mx - 30, LOGICAL_H * 0.52, mx + 24, LOGICAL_H);
              cctx.stroke();
            }
          } else if (tableTexture === 'crystal') {
            const crystalSheen = cctx.createLinearGradient(0, 0, LOGICAL_W, LOGICAL_H);
            crystalSheen.addColorStop(0, 'rgba(103, 232, 249, 0.08)');
            crystalSheen.addColorStop(0.35, 'rgba(236, 254, 255, 0.2)');
            crystalSheen.addColorStop(0.65, 'rgba(34, 211, 238, 0.06)');
            crystalSheen.addColorStop(1, 'rgba(236, 254, 255, 0.16)');
            cctx.fillStyle = crystalSheen;
            cctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);
          } else if (tableTexture === 'carbon') {
            cctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
            for (let y = 0; y < LOGICAL_H; y += 8) {
              for (let x = (y % 16 === 0 ? 0 : 4); x < LOGICAL_W; x += 8) {
                cctx.fillRect(x, y, 4, 4);
              }
            }
          } else if (tableTexture === 'sapphire') {
            const sapSheen = cctx.createLinearGradient(0, 0, LOGICAL_W, 0);
            sapSheen.addColorStop(0, 'rgba(56, 189, 248, 0.05)');
            sapSheen.addColorStop(0.5, 'rgba(186, 230, 253, 0.14)');
            sapSheen.addColorStop(1, 'rgba(56, 189, 248, 0.05)');
            cctx.fillStyle = sapSheen;
            cctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);
          }
          cctx.restore();

          // Mitered 45° corner joint lines on wood/stone rails
          cctx.strokeStyle = isLightSurface ? 'rgba(15, 23, 42, 0.18)' : 'rgba(0, 0, 0, 0.36)';
          cctx.lineWidth = 1.5;
          cctx.beginPath();
          cctx.moveTo(14, 14); cctx.lineTo(RAIL_PAD - 8, RAIL_PAD - 8);
          cctx.moveTo(LOGICAL_W - 14, 14); cctx.lineTo(LOGICAL_W - RAIL_PAD + 8, RAIL_PAD - 8);
          cctx.moveTo(14, LOGICAL_H - 14); cctx.lineTo(RAIL_PAD - 8, LOGICAL_H - RAIL_PAD + 8);
          cctx.moveTo(LOGICAL_W - 14, LOGICAL_H - 14); cctx.lineTo(LOGICAL_W - RAIL_PAD + 8, LOGICAL_H - RAIL_PAD + 8);
          cctx.stroke();

          // Specular outer bezel line & inner recessed pinstripe
          cctx.strokeStyle =
            tableTexture === 'obsidian' || tableTexture === 'carbon'
              ? 'rgba(245, 158, 11, 0.46)'
              : tableTexture === 'sapphire'
                ? 'rgba(125, 211, 252, 0.42)'
                : isLightSurface
                  ? 'rgba(15, 23, 42, 0.24)'
                  : 'rgba(255,255,255,0.2)';
          cctx.lineWidth = 2;
          cctx.beginPath();
          cctx.roundRect(6, 6, LOGICAL_W - 12, LOGICAL_H - 12, 30);
          cctx.stroke();

          // Ornate Sculpted Corner & Side Metallic Plates with countersunk rivets
          const isCoolPlate = tableTexture === 'sapphire' || tableTexture === 'crystal';
          const drawCornerPlate = (x: number, y: number, w: number, h: number, r: number, rivetX: number, rivetY: number) => {
            const g = cctx.createLinearGradient(x, y, x + w, y + h);
            if (isCoolPlate) {
              g.addColorStop(0, trimTone);
              g.addColorStop(0.35, '#94a3b8');
              g.addColorStop(0.75, '#475569');
              g.addColorStop(1, '#1e293b');
            } else {
              g.addColorStop(0, trimTone);
              g.addColorStop(0.32, tableItem.accentColor);
              g.addColorStop(0.68, '#8a5d14');
              g.addColorStop(1, '#2b1a06');
            }
            cctx.fillStyle = g;
            cctx.beginPath();
            cctx.roundRect(x, y, w, h, r);
            cctx.fill();

            cctx.strokeStyle = 'rgba(255,255,255,0.42)';
            cctx.lineWidth = 1.2;
            cctx.stroke();

            cctx.fillStyle = 'rgba(15,23,42,0.58)';
            cctx.beginPath();
            cctx.arc(rivetX, rivetY, 2.2, 0, Math.PI * 2);
            cctx.fill();
          };
          drawCornerPlate(4, 4, 74, 74, 27, 22, 22);
          drawCornerPlate(LOGICAL_W - 78, 4, 74, 74, 27, LOGICAL_W - 22, 22);
          drawCornerPlate(4, LOGICAL_H - 78, 74, 74, 27, 22, LOGICAL_H - 22);
          drawCornerPlate(LOGICAL_W - 78, LOGICAL_H - 78, 74, 74, 27, LOGICAL_W - 22, LOGICAL_H - 22);
          drawCornerPlate(LOGICAL_W / 2 - 36, 4, 72, 28, 9, LOGICAL_W / 2 - 22, 14);
          drawCornerPlate(LOGICAL_W / 2 - 36, LOGICAL_H - 32, 72, 28, 9, LOGICAL_W / 2 + 22, LOGICAL_H - 14);

          // Inner recessed dark cushion lip molding
          cctx.fillStyle = isLightSurface ? '#475569' : '#090e1a';
          cctx.beginPath();
          cctx.roundRect(RAIL_PAD - 16, RAIL_PAD - 16, TABLE_WIDTH + 32, TABLE_HEIGHT + 32, 14);
          cctx.fill();

          if (tableTexture === 'obsidian' || tableTexture === 'emerald' || tableTexture === 'carbon' || tableTexture === 'sapphire') {
            cctx.strokeStyle =
              tableTexture === 'sapphire'
                ? 'rgba(56, 189, 248, 0.36)'
                : tableTexture === 'emerald'
                  ? 'rgba(250, 204, 21, 0.32)'
                  : 'rgba(251, 191, 36, 0.38)';
            cctx.lineWidth = 1.2;
            cctx.beginPath();
            cctx.roundRect(RAIL_PAD - 12, RAIL_PAD - 12, TABLE_WIDTH + 24, TABLE_HEIGHT + 24, 12);
            cctx.stroke();
          }

          // 2. Playing Surface (Tournament Worsted Felt with Overhead Mafia Club Pendant Spotlight)
          cctx.save();
          cctx.translate(RAIL_PAD, RAIL_PAD);
          const pattern = highQuality
            ? getFeltPattern(cctx, tableItem.id, tableItem.primaryColor)
            : null;
          cctx.fillStyle = pattern || tableItem.primaryColor;
          cctx.fillRect(0, 0, TABLE_WIDTH, TABLE_HEIGHT);

          const bloomStrength = p.settings.graphicsQuality === 'high' ? 0.64 : highQuality ? 0.5 : 0.28;
          const glowLight = cctx.createRadialGradient(
            TABLE_WIDTH * 0.5,
            TABLE_HEIGHT * 0.48,
            34,
            TABLE_WIDTH * 0.5,
            TABLE_HEIGHT * 0.5,
            TABLE_WIDTH * 0.72,
          );
          glowLight.addColorStop(0, feltGlow);
          glowLight.addColorStop(0.45, 'rgba(255,255,255,0.07)');
          glowLight.addColorStop(0.75, 'rgba(0,0,0,0)');
          glowLight.addColorStop(1, isLightSurface ? 'rgba(15,23,42,0.22)' : 'rgba(0,0,0,0.4)');
          cctx.globalAlpha = bloomStrength;
          cctx.fillStyle = glowLight;
          cctx.fillRect(0, 0, TABLE_WIDTH, TABLE_HEIGHT);
          cctx.globalAlpha = 1;

          // 3D Sloped Cushion Nose Edges & Deep Inner Bevel Shadow
          cctx.strokeStyle = isLightSurface ? 'rgba(15,23,42,0.34)' : 'rgba(0,0,0,0.56)';
          cctx.lineWidth = 11;
          cctx.strokeRect(-4, -4, TABLE_WIDTH + 8, TABLE_HEIGHT + 8);

          cctx.strokeStyle = 'rgba(255,255,255,0.12)';
          cctx.lineWidth = 1.4;
          cctx.strokeRect(0.5, 0.5, TABLE_WIDTH - 1, TABLE_HEIGHT - 1);

          // Baulk / Headstring line, Subtle Baulk D-Arc, & Foot Spot Ring
          cctx.strokeStyle = isLightSurface ? 'rgba(15,23,42,0.3)' : 'rgba(255,255,255,0.22)';
          cctx.lineWidth = 1.5;
          cctx.beginPath();
          cctx.moveTo(HEADSTRING_X, 0);
          cctx.lineTo(HEADSTRING_X, TABLE_HEIGHT);
          cctx.stroke();

          cctx.beginPath();
          cctx.arc(HEADSTRING_X, TABLE_HEIGHT / 2, 74, Math.PI * 0.5, Math.PI * 1.5);
          cctx.stroke();

          cctx.fillStyle = isLightSurface ? 'rgba(15,23,42,0.34)' : 'rgba(255,255,255,0.28)';
          cctx.beginPath();
          cctx.arc(735, TABLE_HEIGHT / 2, 4, 0, Math.PI * 2);
          cctx.fill();
          cctx.beginPath();
          cctx.arc(735, TABLE_HEIGHT / 2, 10, 0, Math.PI * 2);
          cctx.stroke();

          // 3. Six Recessed Stitched Leather Pockets
          for (const pocket of POCKETS) {
            cctx.fillStyle = '#140c08';
            cctx.beginPath();
            cctx.arc(pocket.x, pocket.y, pocket.radius + 7, 0, Math.PI * 2);
            cctx.fill();

            cctx.strokeStyle = 'rgba(232,199,130,0.18)';
            cctx.lineWidth = 1;
            cctx.setLineDash([3, 3]);
            cctx.beginPath();
            cctx.arc(pocket.x, pocket.y, pocket.radius + 4, 0, Math.PI * 2);
            cctx.stroke();
            cctx.setLineDash([]);

            const wellGrad = cctx.createRadialGradient(
              pocket.x,
              pocket.y,
              4,
              pocket.x,
              pocket.y,
              pocket.radius,
            );
            wellGrad.addColorStop(0, '#020408');
            wellGrad.addColorStop(0.7, '#090f1d');
            wellGrad.addColorStop(1, '#1e293b');
            cctx.fillStyle = wellGrad;
            cctx.beginPath();
            cctx.arc(pocket.x, pocket.y, pocket.radius, 0, Math.PI * 2);
            cctx.fill();
          }

          // 4. Dual-Bevel Diamond Rail Sights on outer wood frame
          const drawDiamond = (cx: number, cy: number) => {
            cctx.save();
            cctx.translate(cx, cy);
            cctx.fillStyle = tableItem.accentColor;
            cctx.beginPath();
            cctx.moveTo(0, -5.5);
            cctx.lineTo(5.5, 0);
            cctx.lineTo(0, 5.5);
            cctx.lineTo(-5.5, 0);
            cctx.closePath();
            cctx.fill();
            cctx.fillStyle = 'rgba(255,255,255,0.45)';
            cctx.beginPath();
            cctx.moveTo(0, -3);
            cctx.lineTo(3, 0);
            cctx.lineTo(0, 0);
            cctx.lineTo(-3, 0);
            cctx.closePath();
            cctx.fill();
            cctx.strokeStyle = 'rgba(0,0,0,0.45)';
            cctx.lineWidth = 0.8;
            cctx.stroke();
            cctx.restore();
          };
          const sightXs = [125, 250, 375, 625, 750, 875];
          for (const sx of sightXs) {
            drawDiamond(sx, -34);
            drawDiamond(sx, TABLE_HEIGHT + 34);
          }
          const sightYs = [125, 250, 375];
          for (const sy of sightYs) {
            drawDiamond(-34, sy);
            drawDiamond(TABLE_WIDTH + 34, sy);
          }

          cctx.restore();
          cctx.restore();
          tableCacheKeyRef.current = tableKey;
        }
      }

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(cacheCanvas, 0, 0);

      ctx.save();
      ctx.scale(scaleX, scaleY);
      ctx.save();
      ctx.translate(RAIL_PAD, RAIL_PAD);

      // Highlight kitchen zone during headstring ball-in-hand
      if (p.canShoot && p.ballInHand && p.headstringOnly && !p.isSimulating) {
        ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
        ctx.fillRect(0, 0, HEADSTRING_X, TABLE_HEIGHT);
      }

      // 5. Render 16 Physics Balls
      const balls = ballsRef.current;
      for (const ball of balls) {
        if (ball.pocketed && ball.pocketAnimProgress >= 1) continue;

        const shrink = ball.pocketed ? Math.max(0.1, 1 - ball.pocketAnimProgress * 0.85) : 1;
        const alpha = ball.pocketed ? Math.max(0, 1 - ball.pocketAnimProgress) : 1;
        const r = BALL_RADIUS * shrink;

        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(ball.x, ball.y);

        if (!ball.pocketed) {
          ctx.fillStyle = 'rgba(0, 0, 0, 0.44)';
          ctx.beginPath();
          ctx.ellipse(3.2, 4.6, r * 1.06, r * 0.96, 0.22, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.clip();

        const colorInfo = BALL_COLORS[ball.number] || { base: '#f8fafc', label: '' };

        if (ball.group === 'stripe') {
          ctx.fillStyle = '#f8fafc';
          ctx.fillRect(-r, -r, r * 2, r * 2);

          const stripeAngle = Math.atan2(ball.rollDirY, ball.rollDirX);
          ctx.save();
          ctx.rotate(stripeAngle);
          ctx.fillStyle = colorInfo.base;
          const shift = Math.sin(ball.rollPhase) * r * 0.22;
          ctx.fillRect(-r, -r * 0.56 + shift, r * 2, r * 1.12);
          ctx.restore();
        } else {
          ctx.fillStyle = colorInfo.base;
          ctx.fillRect(-r, -r, r * 2, r * 2);
        }

        if (ball.number > 0) {
          const offsetX = Math.cos(ball.rollPhase) * ball.rollDirX * r * 0.18;
          const offsetY = Math.cos(ball.rollPhase) * ball.rollDirY * r * 0.18;

          ctx.fillStyle = '#f8fafc';
          ctx.beginPath();
          ctx.arc(offsetX, offsetY, r * 0.45, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = '#0f172a';
          ctx.font = `700 ${Math.max(8, Math.round(r * 0.62))}px "JetBrains Mono", sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(ball.number), offsetX, offsetY + 0.5);
        } else if (Math.abs(p.spinX) > 0.05 || Math.abs(p.spinY) > 0.05) {
          if (!p.isSimulating) {
            ctx.fillStyle = 'rgba(220, 38, 38, 0.88)';
            ctx.beginPath();
            ctx.arc(p.spinX * r * 0.45, -p.spinY * r * 0.45, r * 0.19, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        if (!ballShadeSpriteRef.current) {
          const sprite = document.createElement('canvas');
          const spriteSize = 64;
          const half = spriteSize / 2;
          sprite.width = spriteSize;
          sprite.height = spriteSize;
          const sctx = sprite.getContext('2d');
          if (sctx) {
            sctx.translate(half, half);
            const shade = sctx.createRadialGradient(-half * 0.36, -half * 0.36, half * 0.08, 0, 0, half);
            shade.addColorStop(0, 'rgba(255,255,255,0.72)');
            shade.addColorStop(0.24, 'rgba(255,255,255,0.16)');
            shade.addColorStop(0.72, 'rgba(0,0,0,0.08)');
            shade.addColorStop(1, 'rgba(0,0,0,0.48)');
            sctx.fillStyle = shade;
            sctx.beginPath();
            sctx.arc(0, 0, half, 0, Math.PI * 2);
            sctx.fill();
          }
          ballShadeSpriteRef.current = sprite;
        }
        ctx.drawImage(ballShadeSpriteRef.current, -r, -r, r * 2, r * 2);

        if (highQuality && !ball.pocketed) {
          // Subtle bottom rim bounce from felt illumination + crisp studio key highlight
          ctx.fillStyle = tableItem.tableMeta?.feltGlow || tableItem.primaryColor;
          ctx.globalAlpha = 0.14 * alpha;
          ctx.beginPath();
          ctx.ellipse(0, r * 0.72, r * 0.68, r * 0.24, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = alpha;

          ctx.fillStyle = 'rgba(255,255,255,0.52)';
          ctx.beginPath();
          ctx.ellipse(-r * 0.34, -r * 0.36, r * 0.23, r * 0.14, -Math.PI / 4, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.restore();
      }

      // Highlight 9-Ball legal lowest object ball subtly when stationary
      if (p.gameVariant === '9ball' && p.targetBallNumber && !p.isSimulating) {
        const lowestBall = balls.find((b) => !b.pocketed && b.number === p.targetBallNumber);
        if (lowestBall) {
          ctx.save();
          ctx.strokeStyle = 'rgba(251, 191, 36, 0.8)';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.arc(lowestBall.x, lowestBall.y, BALL_RADIUS + 5, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
      }

      // 6. Ball-in-Hand Halo Indicator (Self: sky blue/crimson, Opponent: brushed amber-rose)
      const cue = balls.find((b) => b.id === 0);
      if (cue && !cue.pocketed && p.ballInHand && !p.isSimulating && (p.canShoot || p.isOpponentTurn)) {
        const ds = dragStateRef.current;
        const valid = p.canShoot && ds.mode === 'place_cue' ? ds.cueCandidateValid : true;
        ctx.save();
        ctx.strokeStyle = p.canShoot ? (valid ? '#38bdf8' : '#f87171') : '#fb923c';
        ctx.lineWidth = 2.4;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.arc(cue.x, cue.y, BALL_RADIUS + 8, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Highlight AI planned target object ball subtly during AI aiming preview
      if (p.showAiAimGuide && p.aiTargetBallId && !p.isSimulating) {
        const aiTarget = balls.find((b) => !b.pocketed && b.id === p.aiTargetBallId);
        if (aiTarget) {
          ctx.save();
          ctx.strokeStyle = 'rgba(250, 204, 21, 0.92)';
          ctx.lineWidth = 2.6;
          ctx.setLineDash([5, 3]);
          ctx.beginPath();
          ctx.arc(aiTarget.x, aiTarget.y, BALL_RADIUS + 7, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
      }

      // Smooth opponent cue interpolation and lunge decay
      const ov = oppVisualRef.current;
      if (!p.isSimulating && p.isOpponentTurn && !p.canShoot) {
        ov.angle = lerpAngle(ov.angle, p.opponentAimAngle ?? 0, Math.min(1, dt * 16));
        ov.power += ((p.opponentAimPower ?? 0) - ov.power) * Math.min(1, dt * 18);
        if (ov.strikeFlash > 0) {
          ov.strikeFlash = Math.max(0, ov.strikeFlash - dt * 5.2);
        }
      } else {
        ov.power = 0;
        ov.strikeFlash = 0;
      }

      const showSelfGuide = Boolean(cue && !cue.pocketed && !p.isSimulating && (p.canShoot || p.showAiAimGuide));
      const showOppGuide = Boolean(
        cue && !cue.pocketed && !p.isSimulating && !p.canShoot && !p.showAiAimGuide && p.isOpponentTurn,
      );

      // 7. Crisp Aiming Sight Lines & Full-Length Luxury Cue Stick (Self or Live Opponent)
      if (cue && (showSelfGuide || showOppGuide)) {
        const isRemoteAim = showOppGuide;
        const activeAimAngle = isRemoteAim ? ov.angle : p.aimAngle;
        const activeAimPower = isRemoteAim ? ov.power : p.power;
        const activeSpinX = isRemoteAim ? p.opponentSpinX ?? 0 : p.spinX;
        const activeSpinY = isRemoteAim ? p.opponentSpinY ?? 0 : p.spinY;
        const activeStrikeFlash = isRemoteAim ? ov.strikeFlash : strikeFlashRef.current;
        const activeCueId = isRemoteAim ? p.opponentCueId || p.equippedCueId : p.equippedCueId;
        const activeCueItem =
          SHOP_CATALOG.find((i) => i.category === 'cue' && i.id === activeCueId) || cueItem;

        const cueStats = getEffectiveCueStats(activeCueId, Boolean(p.isRanked));
        const isProGuide = (p.settings.aimGuide || 'pro') === 'pro';
        const targetGuideLen = isRemoteAim
          ? 76
          : isProGuide
            ? 105 + (cueStats.aim / 100) * 165
            : 48 + (cueStats.aim / 100) * 55;
        const deflectGuideLen = isRemoteAim
          ? 34
          : isProGuide
            ? 52 + (cueStats.aim / 100) * 80
            : 26 + (cueStats.aim / 100) * 32;

        const pred = computeAimPrediction(
          balls,
          activeAimAngle,
          activeSpinY,
          p.currentGroup,
          p.isBreakShot,
          p.gameVariant,
        );

        const lineColor = isRemoteAim
          ? pred.isLegalTarget
            ? '#fb923c'
            : '#fb7185'
          : pred.isLegalTarget
            ? '#ffffff'
            : '#f87171';

        ctx.save();
        if (isRemoteAim) {
          ctx.globalAlpha = 0.84;
          ctx.setLineDash([7, 5]);
        }
        // Subtle dark outer halo under sight line for crystal clarity on any felt color
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.42)';
        ctx.lineWidth = isRemoteAim ? 3.4 : 4.2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cue.x, cue.y);
        ctx.lineTo(pred.ghostX, pred.ghostY);
        ctx.stroke();

        // Primary bright aiming line
        ctx.strokeStyle = lineColor;
        ctx.lineWidth = isRemoteAim ? 1.8 : 2.1;
        ctx.beginPath();
        ctx.moveTo(cue.x, cue.y);
        ctx.lineTo(pred.ghostX, pred.ghostY);
        ctx.stroke();

        // Side-english swerve preview arc when spinX is dialed in (self shot)
        if (!isRemoteAim && isProGuide && Math.abs(activeSpinX) > 0.12) {
          const midX = (cue.x + pred.ghostX) * 0.5;
          const midY = (cue.y + pred.ghostY) * 0.5;
          const perpX = -Math.sin(activeAimAngle);
          const perpY = Math.cos(activeAimAngle);
          const curveAmt = activeSpinX * 16;
          ctx.save();
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.72)';
          ctx.lineWidth = 1.6;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(cue.x, cue.y);
          ctx.quadraticCurveTo(midX + perpX * curveAmt, midY + perpY * curveAmt, pred.ghostX, pred.ghostY);
          ctx.stroke();
          ctx.restore();
        }

        // Ghost ball ring at exact impact point
        ctx.setLineDash(isRemoteAim ? [4, 3] : []);
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
        ctx.lineWidth = isRemoteAim ? 3.2 : 4;
        ctx.beginPath();
        ctx.arc(pred.ghostX, pred.ghostY, BALL_RADIUS, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = lineColor;
        ctx.lineWidth = isRemoteAim ? 1.7 : 2;
        ctx.beginPath();
        ctx.arc(pred.ghostX, pred.ghostY, BALL_RADIUS, 0, Math.PI * 2);
        ctx.stroke();

        if (!pred.isLegalTarget && pred.hitType === 'ball') {
          ctx.setLineDash([]);
          ctx.strokeStyle = '#ef4444';
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.moveTo(pred.ghostX - 5.5, pred.ghostY - 5.5);
          ctx.lineTo(pred.ghostX + 5.5, pred.ghostY + 5.5);
          ctx.moveTo(pred.ghostX + 5.5, pred.ghostY - 5.5);
          ctx.lineTo(pred.ghostX - 5.5, pred.ghostY + 5.5);
          ctx.stroke();
        } else {
          // Center precision dot inside ghost circle
          ctx.fillStyle = lineColor;
          ctx.beginPath();
          ctx.arc(pred.ghostX, pred.ghostY, 2.2, 0, Math.PI * 2);
          ctx.fill();
        }

        // Target ball outgoing trajectory & cue ball deflection/bounce
        if (pred.hitType === 'ball' && pred.targetBallId !== null) {
          const hitBall = balls.find((b) => b.id === pred.targetBallId);
          if (hitBall) {
            ctx.strokeStyle = 'rgba(0,0,0,0.38)';
            ctx.lineWidth = isRemoteAim ? 3.5 : 4.5;
            ctx.beginPath();
            ctx.moveTo(hitBall.x, hitBall.y);
            ctx.lineTo(
              hitBall.x + pred.targetDirX * targetGuideLen,
              hitBall.y + pred.targetDirY * targetGuideLen,
            );
            ctx.stroke();

            ctx.strokeStyle = isRemoteAim
              ? 'rgba(251, 146, 60, 0.85)'
              : pred.isLegalTarget
                ? '#fde047'
                : 'rgba(248, 113, 113, 0.72)';
            ctx.lineWidth = isRemoteAim ? 2.0 : 2.6;
            ctx.beginPath();
            ctx.moveTo(hitBall.x, hitBall.y);
            ctx.lineTo(
              hitBall.x + pred.targetDirX * targetGuideLen,
              hitBall.y + pred.targetDirY * targetGuideLen,
            );
            ctx.stroke();

            ctx.strokeStyle = isRemoteAim ? 'rgba(253, 186, 116, 0.55)' : 'rgba(255, 255, 255, 0.72)';
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(pred.ghostX, pred.ghostY);
            ctx.lineTo(
              pred.ghostX + pred.cueDeflectX * deflectGuideLen,
              pred.ghostY + pred.cueDeflectY * deflectGuideLen,
            );
            ctx.stroke();
          }
        } else {
          ctx.strokeStyle = isRemoteAim ? 'rgba(253, 186, 116, 0.45)' : 'rgba(255, 255, 255, 0.55)';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(pred.ghostX, pred.ghostY);
          ctx.lineTo(
            pred.ghostX + pred.bounceDirX * (deflectGuideLen + 20),
            pred.ghostY + pred.bounceDirY * (deflectGuideLen + 20),
          );
          ctx.stroke();
        }
        ctx.restore();

        // Full-Length Tournament Cue Stick (595px realistic proportional 3D cue)
        const pullback = activeAimPower * 145 - activeStrikeFlash * 30;
        const tipDist = BALL_RADIUS + 11 + Math.max(-5, pullback);
        const cueLength = 595;
        const shaftEnd = 318;
        const cueStyle = activeCueItem.cueStyle || 'classic';
        const wrapColor = activeCueItem.wrapColor || 'rgba(0,0,0,0.42)';

        ctx.save();
        ctx.translate(cue.x, cue.y);
        ctx.rotate(activeAimAngle + Math.PI);
        if (isRemoteAim) {
          ctx.globalAlpha = 0.88;
        }

        // Soft cast shadow on felt
        ctx.fillStyle = 'rgba(0,0,0,0.44)';
        ctx.beginPath();
        ctx.moveTo(tipDist, 3.8);
        ctx.lineTo(tipDist + cueLength, 8.4);
        ctx.lineTo(tipDist + cueLength, 14.2);
        ctx.lineTo(tipDist, 7.2);
        ctx.closePath();
        ctx.fill();

        // Chalked Pro Tip
        ctx.fillStyle = isRemoteAim
          ? '#fb7185'
          : cueStyle === 'royal' || cueStyle === 'burl'
            ? '#0ea5e9'
            : '#38bdf8';
        ctx.beginPath();
        ctx.roundRect(tipDist, -2.3, 5, 4.6, 1.5);
        ctx.fill();

        // Ivory / Titanium Ferrule
        ctx.fillStyle = cueStyle === 'titanium' ? '#cbd5e1' : '#f8fafc';
        ctx.fillRect(tipDist + 5, -2.5, 11.5, 5.0);
        ctx.fillStyle = 'rgba(0,0,0,0.18)';
        ctx.fillRect(tipDist + 5, 1.2, 11.5, 1.3);

        // Tapered Cylindrical 3D Shaft
        const shaftGrad = ctx.createLinearGradient(0, -4.5, 0, 4.5);
        shaftGrad.addColorStop(0, activeCueItem.primaryColor);
        shaftGrad.addColorStop(0.28, 'rgba(255,255,255,0.48)');
        shaftGrad.addColorStop(0.58, activeCueItem.primaryColor);
        shaftGrad.addColorStop(1, 'rgba(0,0,0,0.38)');
        ctx.fillStyle = activeCueItem.primaryColor;
        ctx.beginPath();
        ctx.moveTo(tipDist + 16.5, -2.5);
        ctx.lineTo(tipDist + shaftEnd, -4.4);
        ctx.lineTo(tipDist + shaftEnd, 4.4);
        ctx.lineTo(tipDist + 16.5, 2.5);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = shaftGrad;
        ctx.fill();

        // Joint Collar & Twin Precision Rings
        ctx.fillStyle = activeCueItem.accentColor;
        ctx.fillRect(tipDist + shaftEnd - 3, -4.7, 10, 9.4);
        ctx.fillStyle = '#09090b';
        ctx.fillRect(tipDist + shaftEnd + 1, -4.7, 2, 9.4);

        // Tapered Butt / Forearm & Handle
        const buttGrad = ctx.createLinearGradient(0, -6.8, 0, 6.8);
        buttGrad.addColorStop(0, activeCueItem.secondaryColor);
        buttGrad.addColorStop(0.26, 'rgba(255,255,255,0.28)');
        buttGrad.addColorStop(0.55, activeCueItem.secondaryColor);
        buttGrad.addColorStop(1, '#020617');

        ctx.fillStyle = activeCueItem.secondaryColor;
        ctx.beginPath();
        ctx.moveTo(tipDist + shaftEnd + 7, -4.4);
        ctx.lineTo(tipDist + cueLength, -6.6);
        ctx.lineTo(tipDist + cueLength, 6.6);
        ctx.lineTo(tipDist + shaftEnd + 7, 4.4);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = buttGrad;
        ctx.fill();

        // Forearm Decorative Splice Points (between joint and wrap)
        if (cueStyle === 'burl' || cueStyle === 'royal' || cueStyle === 'classic') {
          ctx.fillStyle = activeCueItem.accentColor;
          ctx.beginPath();
          ctx.moveTo(tipDist + shaftEnd + 12, -3.5);
          ctx.lineTo(tipDist + shaftEnd + 40, -1.1);
          ctx.lineTo(tipDist + shaftEnd + 12, 1.4);
          ctx.closePath();
          ctx.fill();
        }

        // Textured Grip Wrap Section
        ctx.fillStyle = wrapColor;
        ctx.beginPath();
        ctx.moveTo(tipDist + shaftEnd + 44, -4.9);
        ctx.lineTo(tipDist + shaftEnd + 170, -5.9);
        ctx.lineTo(tipDist + shaftEnd + 170, 5.9);
        ctx.lineTo(tipDist + shaftEnd + 44, 4.9);
        ctx.closePath();
        ctx.fill();

        // Craftsmanship Butt Sleeve Inlays by Style
        if (cueStyle === 'gem' || cueStyle === 'royal') {
          ctx.fillStyle = activeCueItem.accentColor;
          for (let d = 0; d < 3; d++) {
            const dx = tipDist + shaftEnd + 190 + d * 24;
            ctx.beginPath();
            ctx.moveTo(dx, -3);
            ctx.lineTo(dx + 7, 0);
            ctx.lineTo(dx, 3);
            ctx.lineTo(dx - 7, 0);
            ctx.closePath();
            ctx.fill();
          }
        } else if (cueStyle === 'pearl') {
          ctx.fillStyle = '#f8fafc';
          for (let d = 0; d < 3; d++) {
            const dx = tipDist + shaftEnd + 192 + d * 24;
            ctx.beginPath();
            ctx.ellipse(dx, 0, 5.5, 2.5, 0, 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (cueStyle === 'carbon' || cueStyle === 'titanium') {
          ctx.fillStyle = 'rgba(255,255,255,0.24)';
          for (let r = 0; r < 6; r++) {
            ctx.fillRect(tipDist + shaftEnd + 184 + r * 12, -5.5, 2.5, 11);
          }
        } else if (cueStyle === 'burl') {
          ctx.fillStyle = '#fef3c7';
          for (let d = 0; d < 4; d++) {
            ctx.fillRect(tipDist + shaftEnd + 186 + d * 18, -3.2, 4, 6.4);
          }
        }

        // Accent Butt Rings & Butt Cap
        ctx.fillStyle = activeCueItem.accentColor;
        ctx.fillRect(tipDist + shaftEnd + 40, -4.9, 4, 9.8);
        ctx.fillRect(tipDist + shaftEnd + 170, -5.9, 4, 11.8);
        ctx.fillRect(tipDist + cueLength - 15, -6.6, 11, 13.2);

        // Rubber Butt Bumper
        ctx.fillStyle = '#09090b';
        ctx.beginPath();
        ctx.roundRect(tipDist + cueLength - 4, -5.6, 7.5, 11.2, 2);
        ctx.fill();

        ctx.restore();
      }

      // 8. Pooled Effect Particles
      const pool = particlesRef.current;
      for (let i = 0; i < pool.length; i++) {
        const pt = pool[i];
        if (!pt.active) continue;
        pt.life += dt;
        if (pt.life >= pt.maxLife) {
          pt.active = false;
          continue;
        }
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.vx *= 0.94;
        pt.vy *= 0.94;
        const a = 1 - pt.life / pt.maxLife;
        ctx.globalAlpha = a;
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      ctx.restore();
      ctx.restore();

      const stillParticles = particlesRef.current.some((pt) => pt.active);
      const stillOpponentAnimating =
        showOppGuide &&
        (Math.abs(ov.power - (p.opponentAimPower ?? 0)) > 0.005 ||
          Math.abs(ov.angle - (p.opponentAimAngle ?? 0)) > 0.005 ||
          ov.strikeFlash > 0);
      if (
        p.isSimulating ||
        stillParticles ||
        stillOpponentAnimating ||
        pendingEventsRef.current.length > 0 ||
        hasPocketAnim ||
        strikeFlashRef.current > 0 ||
        dragStateRef.current.mode !== 'none'
      ) {
        rafId = requestAnimationFrame(render);
      }
    };

    const kick = () => {
      if (!rafId) {
        lastTime = performance.now();
        rafId = requestAnimationFrame(render);
      }
    };
    kickRenderRef.current = kick;
    kick();

    return () => {
      kickRenderRef.current = () => {};
      if (rafId) cancelAnimationFrame(rafId);
      tableCacheCanvasRef.current = null;
      tableCacheKeyRef.current = '';
      ballShadeSpriteRef.current = null;
      feltPatternRef.current = null;
      feltPatternTableIdRef.current = '';
      ctxRef.current = { canvas: null, hdr: false, ctx: null };
    };
  }, [ballsRef, pendingEventsRef, strikeFlashRef]);

  useEffect(() => {
    kickRenderRef.current();
  });

  useEffect(() => {
    const prev = prevPocketedRef.current;
    const added = pocketedObjectBalls.filter((n) => !prev.includes(n));
    prevPocketedRef.current = [...pocketedObjectBalls];
    if (added.length === 0) return;

    setRecentReturnedBalls((cur) => Array.from(new Set([...cur, ...added])));
    const timer = window.setTimeout(() => {
      setRecentReturnedBalls((cur) => cur.filter((id) => !added.includes(id)));
    }, 780);
    return () => window.clearTimeout(timer);
  }, [pocketedObjectBalls]);

  const isId = settings.language === 'id';
  const isPortraitLayout = layoutMode === 'mobile-portrait';
  const isLandscapeMobile = layoutMode === 'mobile-landscape';

  return (
    <div
      ref={containerRef}
      className="w-full h-full flex items-center justify-center select-none touch-none"
    >
      <div
        className={`flex items-center justify-center ${
          isPortraitLayout ? 'flex-col' : 'flex-row'
        }`}
      >
        <canvas
          ref={canvasRef}
          data-testid="billiard-canvas"
          data-turn={currentTurnLabel}
          data-phase={phaseLabel}
          data-simulating={isSimulating ? 'true' : 'false'}
          data-layout={layoutMode}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onWheel={handleWheel}
          className={`${
            isLandscapeMobile ? 'rounded-2xl' : 'rounded-3xl'
          } shadow-[0_24px_60px_rgba(6,7,10,0.68)] cursor-crosshair touch-none relative z-10`}
        />

        {/* Right-Side Brushed Metallic Ball Return Rail (Desktop & Landscape) / Compact Bottom Groove (Portrait) */}
        <div
          ref={chuteRef}
          aria-label={isId ? 'Saluran Pengembali Bola' : 'Ball Return Channel'}
          data-testid="ball-return-chute"
          className={`relative z-0 flex items-center justify-start gap-1 bg-gradient-to-b from-[#1d2028] via-[#0d0f15] to-[#1d2028] border border-zinc-400/25 shadow-[0_12px_28px_rgba(0,0,0,0.75),inset_0_2px_6px_rgba(0,0,0,0.85)] ${
            isPortraitLayout
              ? '-mt-1 h-6 rounded-b-xl px-2 overflow-x-auto overflow-y-hidden'
              : isLandscapeMobile
                ? '-ml-1.5 w-7 rounded-r-xl px-0.5 py-2 flex-col-reverse overflow-x-hidden overflow-y-auto bg-gradient-to-r'
                : '-ml-2 w-9 rounded-b-2xl rounded-r-2xl rounded-tl-none px-1 py-2.5 flex-col-reverse overflow-x-hidden overflow-y-auto bg-gradient-to-r'
          }`}
        >
          {/* Metallic Dual Guide Wire Accent */}
          {!isPortraitLayout && (
            <>
              <div
                aria-hidden="true"
                className="absolute inset-y-2.5 left-1.5 w-px bg-gradient-to-b from-zinc-400/45 via-zinc-300/20 to-zinc-400/45 pointer-events-none"
              />
              <div
                aria-hidden="true"
                className="absolute inset-y-2.5 right-1.5 w-px bg-gradient-to-b from-zinc-400/45 via-zinc-300/20 to-zinc-400/45 pointer-events-none"
              />
            </>
          )}

          {pocketedObjectBalls.map((n) => {
            const color = BALL_COLORS[n]?.base || '#fff';
            const isRolling = recentReturnedBalls.includes(n);
            return (
              <span
                key={n}
                title={`#${n}`}
                className={`relative z-10 ${
                  isLandscapeMobile ? 'w-3.5 h-3.5 text-[7px]' : 'w-4 h-4 sm:w-5 sm:h-5 text-[8px] sm:text-[9px]'
                } rounded-full border border-white/65 flex items-center justify-center font-extrabold shrink-0 shadow-[inset_0_2px_3px_rgba(255,255,255,0.55),0_2px_5px_rgba(0,0,0,0.65)] ${
                  isRolling ? 'ball-return-rolling' : ''
                }`}
                style={{
                  background:
                    n > 8
                      ? `linear-gradient(to bottom, #f8fafc 22%, ${color} 22%, ${color} 78%, #f8fafc 78%)`
                      : color,
                  color: n <= 8 ? '#ffffff' : '#09090b',
                }}
              >
                {n}
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
};
