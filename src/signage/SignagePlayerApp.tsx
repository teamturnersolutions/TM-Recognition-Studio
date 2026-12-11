import { useCallback, useEffect, useRef, useState } from 'react';
import { appConfig } from '../config/appConfig';
import { MIN_REFRESH_INTERVAL_MS } from '../types/publication';
import { checkAndLoadDcPublication } from './publicationFetcher';
import { computeNextRefreshDelayMs } from './refreshScheduler';
import type { LoadedSignageBundle } from './signageCache';
import { useSlideRotation } from './useSlideRotation';

interface SignagePlayerAppProps {
  dcId: string;
}

type PlayerPhase = 'initializing' | 'playing' | 'waiting';

export function SignagePlayerApp({ dcId }: SignagePlayerAppProps) {
  const [phase, setPhase] = useState<PlayerPhase>('initializing');
  const [latestBundle, setLatestBundle] = useState<LoadedSignageBundle | null>(null);

  const { activeBundle, currentSlide } = useSlideRotation(
    latestBundle,
    appConfig.defaultSlideDurationMs,
  );

  const activeBundleRef = useRef<LoadedSignageBundle | null>(null);
  activeBundleRef.current = activeBundle;

  const lastCheckMsRef = useRef<number>(0);
  const degradedOfflineRef = useRef<boolean>(false);
  const inFlightRef = useRef<boolean>(false);

  const performCheck = useCallback(
    async (isStartup: boolean) => {
      if (inFlightRef.current) {
        return;
      }
      if (!isStartup) {
        const elapsed = Date.now() - lastCheckMsRef.current;
        if (lastCheckMsRef.current > 0 && elapsed < MIN_REFRESH_INTERVAL_MS) {
          return;
        }
      }

      inFlightRef.current = true;
      lastCheckMsRef.current = Date.now();

      try {
        const outcome = await checkAndLoadDcPublication(dcId, activeBundleRef.current);

        switch (outcome.kind) {
          case 'updated':
          case 'recovered-from-cache':
            degradedOfflineRef.current = outcome.kind === 'recovered-from-cache';
            setLatestBundle(outcome.bundle);
            setPhase('playing');
            break;

          case 'unchanged':
            degradedOfflineRef.current = false;
            if (activeBundleRef.current && outcome.etag) {
              activeBundleRef.current.etag = outcome.etag;
            }
            setPhase('playing');
            break;

          case 'empty':
            degradedOfflineRef.current = false;
            setLatestBundle(null);
            setPhase('waiting');
            break;

          case 'error-keep-current':
            degradedOfflineRef.current = true;
            setPhase('playing');
            break;

          case 'error-no-cache':
            degradedOfflineRef.current = true;
            setPhase('waiting');
            break;
        }
      } finally {
        inFlightRef.current = false;
      }
    },
    [dcId],
  );

  // Startup check + scheduled top-of-interval polling loop
  useEffect(() => {
    let cancelled = false;
    let timerId: number | undefined;

    const scheduleNext = () => {
      if (cancelled) {
        return;
      }
      const now = Date.now();
      const delayMs = computeNextRefreshDelayMs(
        now,
        appConfig.refreshIntervalHours,
        lastCheckMsRef.current || now,
      );

      timerId = window.setTimeout(async () => {
        if (cancelled) {
          return;
        }
        await performCheck(false);
        scheduleNext();
      }, delayMs);
    };

    void (async () => {
      await performCheck(true);
      scheduleNext();
    })();

    // When connectivity returns after an offline failure, resume checks respecting the 1h floor
    // (or immediately if no presentation is currently loaded on screen).
    const handleOnline = () => {
      if (cancelled || !degradedOfflineRef.current) {
        return;
      }
      if (!activeBundleRef.current) {
        void performCheck(true);
      } else if (Date.now() - lastCheckMsRef.current >= MIN_REFRESH_INTERVAL_MS) {
        void performCheck(false);
      }
    };

    window.addEventListener('online', handleOnline);

    return () => {
      cancelled = true;
      if (timerId !== undefined) {
        window.clearTimeout(timerId);
      }
      window.removeEventListener('online', handleOnline);
    };
  }, [performCheck]);

  // Active fullscreen chrome-free signage slide presentation
  if (phase === 'playing' && currentSlide) {
    return (
      <div
        data-testid="signage-stage"
        className="flex h-screen w-screen cursor-none items-center justify-center overflow-hidden bg-black select-none"
      >
        <img
          key={currentSlide.objectUrl}
          src={currentSlide.objectUrl}
          alt={currentSlide.label}
          draggable={false}
          className="aspect-video max-h-screen max-w-screen w-full object-contain"
        />
      </div>
    );
  }

  // Branded waiting-for-publication screen (also shown briefly during initial boot)
  return (
    <div
      data-testid="signage-waiting"
      className="flex h-screen w-screen cursor-none flex-col items-center justify-center overflow-hidden bg-slate-950 px-8 text-center text-white select-none"
    >
      <div className="flex max-w-xl flex-col items-center rounded-3xl border border-slate-800/90 bg-slate-900/80 px-12 py-10 shadow-2xl">
        <img
          src="/icons/icon-bjs.png"
          alt="BJ's Wholesale Club"
          draggable={false}
          className="h-20 w-auto object-contain drop-shadow-md"
        />
        <div className="mt-5 inline-flex items-center rounded-full border border-red-500/40 bg-red-950/60 px-4 py-1 text-xs font-bold tracking-widest text-red-200 uppercase">
          DC {dcId} &middot; Digital Signage
        </div>
        <h1 className="mt-4 text-2xl font-extrabold tracking-tight text-white">
          TM Spotlight Studio
        </h1>
        <p className="mt-2 text-sm text-slate-400">
          {phase === 'initializing'
            ? 'Loading active presentation…'
            : `Waiting for an active recognition publication for DC ${dcId}.`}
        </p>
      </div>
    </div>
  );
}
