import { useCallback, useEffect, useState } from 'react';
import { classifyViewportLayout, type ViewportPlayLayout } from '../game/viewportLayout.ts';

type FullscreenDocument = Document & {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type FullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

type LockableScreenOrientation = ScreenOrientation & {
  lock?: (orientation: 'landscape' | 'landscape-primary' | 'portrait' | 'any') => Promise<void>;
  unlock?: () => void;
};

export function isFullscreenSupported(): boolean {
  if (typeof document === 'undefined') return false;
  const docAny = document as FullscreenDocument;
  return Boolean(document.fullscreenEnabled || docAny.webkitFullscreenEnabled);
}

export function isNativeFullscreenActive(): boolean {
  if (typeof document === 'undefined') return false;
  const docAny = document as FullscreenDocument;
  return Boolean(document.fullscreenElement || docAny.webkitFullscreenElement);
}

export async function tryLockLandscapeOrientation(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof screen === 'undefined') return false;
  try {
    const orientation = screen.orientation as LockableScreenOrientation | undefined;
    if (orientation && typeof orientation.lock === 'function') {
      await orientation.lock('landscape');
      return true;
    }
  } catch {
    // Orientation lock is optional and unsupported on iOS Safari, desktop browsers, or non-fullscreen tabs.
  }
  return false;
}

export function tryUnlockOrientation(): void {
  if (typeof window === 'undefined' || typeof screen === 'undefined') return;
  try {
    const orientation = screen.orientation as LockableScreenOrientation | undefined;
    if (orientation && typeof orientation.unlock === 'function') {
      orientation.unlock();
    }
  } catch {
    // Safe no-op on browsers without orientation.unlock support.
  }
}

export async function enterFullscreenAndLandscape(
  targetElement?: HTMLElement | null,
): Promise<{ nativeFullscreen: boolean; orientationLocked: boolean }> {
  if (typeof document === 'undefined') {
    return { nativeFullscreen: false, orientationLocked: false };
  }

  let nativeFullscreen = isNativeFullscreenActive();
  const target = (targetElement || document.documentElement) as FullscreenElement;

  if (!nativeFullscreen && target) {
    try {
      if (typeof target.requestFullscreen === 'function') {
        try {
          await target.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions);
        } catch {
          await target.requestFullscreen();
        }
        nativeFullscreen = isNativeFullscreenActive() || true;
      } else if (typeof target.webkitRequestFullscreen === 'function') {
        await target.webkitRequestFullscreen();
        nativeFullscreen = isNativeFullscreenActive() || true;
      }
    } catch {
      nativeFullscreen = isNativeFullscreenActive();
    }
  }

  const orientationLocked = await tryLockLandscapeOrientation();
  return { nativeFullscreen, orientationLocked };
}

export async function exitFullscreenAndRestoreOrientation(): Promise<void> {
  if (typeof document === 'undefined') return;
  const docAny = document as FullscreenDocument;
  tryUnlockOrientation();
  if (!isNativeFullscreenActive()) return;
  try {
    if (typeof document.exitFullscreen === 'function') {
      await document.exitFullscreen();
    } else if (typeof docAny.webkitExitFullscreen === 'function') {
      await docAny.webkitExitFullscreen();
    }
  } catch {
    // Safe no-op if browser already exited fullscreen.
  }
}

export async function toggleDocumentFullscreen(): Promise<boolean> {
  if (isNativeFullscreenActive()) {
    await exitFullscreenAndRestoreOrientation();
    return false;
  }
  const result = await enterFullscreenAndLandscape();
  return result.nativeFullscreen;
}

export function useFullscreenState(targetRef?: React.RefObject<HTMLElement | null>) {
  const [nativeFullscreen, setNativeFullscreen] = useState<boolean>(() => isNativeFullscreenActive());
  const [immersiveFallback, setImmersiveFallback] = useState<boolean>(false);

  useEffect(() => {
    const sync = () => {
      const active = isNativeFullscreenActive();
      setNativeFullscreen(active);
      if (!active) {
        tryUnlockOrientation();
      }
    };
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      document.removeEventListener('webkitfullscreenchange', sync);
      tryUnlockOrientation();
    };
  }, []);

  const isFullscreen = nativeFullscreen || immersiveFallback;

  const toggleFullscreen = useCallback(async () => {
    if (isNativeFullscreenActive() || immersiveFallback) {
      setImmersiveFallback(false);
      await exitFullscreenAndRestoreOrientation();
      setNativeFullscreen(isNativeFullscreenActive());
      return;
    }

    const res = await enterFullscreenAndLandscape(targetRef?.current);
    const activeNow = isNativeFullscreenActive();
    setNativeFullscreen(activeNow);
    if (!res.nativeFullscreen && !activeNow) {
      // iOS Safari & embedded preview fallback: engage clean edge-to-edge immersive viewport mode
      setImmersiveFallback(true);
    }
  }, [immersiveFallback, targetRef]);

  return {
    isFullscreen,
    nativeFullscreen,
    immersiveFallback,
    toggleFullscreen,
    canToggleFullscreen: true,
  };
}

export function useViewportPlayLayout(): ViewportPlayLayout {
  const readMode = () => {
    if (typeof window === 'undefined') return 'desktop' as ViewportPlayLayout;
    const coarsePointer =
      typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    return classifyViewportLayout({
      width: window.innerWidth,
      height: window.innerHeight,
      coarsePointer,
    });
  };

  const [layoutMode, setLayoutMode] = useState<ViewportPlayLayout>(readMode);

  useEffect(() => {
    let timerId: number | null = null;
    const sync = () => {
      setLayoutMode(readMode());
    };
    const delayedSync = () => {
      sync();
      if (timerId !== null) window.clearTimeout(timerId);
      timerId = window.setTimeout(sync, 140);
    };

    window.addEventListener('resize', sync);
    window.addEventListener('orientationchange', delayedSync);
    document.addEventListener('fullscreenchange', delayedSync);
    document.addEventListener('webkitfullscreenchange', delayedSync);
    return () => {
      if (timerId !== null) window.clearTimeout(timerId);
      window.removeEventListener('resize', sync);
      window.removeEventListener('orientationchange', delayedSync);
      document.removeEventListener('fullscreenchange', delayedSync);
      document.removeEventListener('webkitfullscreenchange', delayedSync);
    };
  }, []);

  return layoutMode;
}
