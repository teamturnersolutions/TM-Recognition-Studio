import { useEffect, useRef, useState } from 'react';
import { DEFAULT_SLIDE_DURATION_MS } from '../types/publication';
import {
  pruneOldSignageCaches,
  releaseSignageBundleUrls,
  type LoadedSignageBundle,
  type LoadedSignageSlide,
} from './signageCache';

export interface SlideRotationState {
  activeBundle: LoadedSignageBundle | null;
  currentSlide: LoadedSignageSlide | null;
  slideIndex: number;
}

/**
 * Manages continuous 0 -> N-1 -> 0 slide rotation and guarantees that newly downloaded
 * publications swap seamlessly ONLY at a slide transition boundary without interrupting
 * an active slide mid-display.
 */
export function useSlideRotation(
  initialOrIncomingBundle: LoadedSignageBundle | null,
  fallbackDurationMs: number = DEFAULT_SLIDE_DURATION_MS,
): SlideRotationState {
  const [activeBundle, setActiveBundle] = useState<LoadedSignageBundle | null>(
    initialOrIncomingBundle,
  );
  const [slideIndex, setSlideIndex] = useState(0);

  const stagedBundleRef = useRef<LoadedSignageBundle | null>(null);
  const activeBundleRef = useRef<LoadedSignageBundle | null>(activeBundle);
  activeBundleRef.current = activeBundle;

  // Stage incoming bundle or activate immediately if nothing is playing yet
  useEffect(() => {
    if (!initialOrIncomingBundle) {
      if (stagedBundleRef.current) {
        releaseSignageBundleUrls(stagedBundleRef.current);
        stagedBundleRef.current = null;
      }
      if (activeBundleRef.current) {
        releaseSignageBundleUrls(activeBundleRef.current);
      }
      setActiveBundle(null);
      setSlideIndex(0);
      return;
    }

    const current = activeBundleRef.current;
    if (!current) {
      setActiveBundle(initialOrIncomingBundle);
      setSlideIndex(0);
      void pruneOldSignageCaches(
        initialOrIncomingBundle.dcId,
        initialOrIncomingBundle.publicationId,
      );
      return;
    }

    if (current.publicationId === initialOrIncomingBundle.publicationId) {
      return;
    }

    // Replace any previously staged-but-unactivated bundle
    if (
      stagedBundleRef.current &&
      stagedBundleRef.current.publicationId !== initialOrIncomingBundle.publicationId
    ) {
      releaseSignageBundleUrls(stagedBundleRef.current);
    }
    stagedBundleRef.current = initialOrIncomingBundle;
  }, [initialOrIncomingBundle]);

  // Continuous rotation timer + slide-boundary promotion
  useEffect(() => {
    if (!activeBundle || activeBundle.slides.length === 0) {
      return;
    }

    const safeIndex = slideIndex < activeBundle.slides.length ? slideIndex : 0;
    const currentSlide = activeBundle.slides[safeIndex];
    const duration = Math.max(
      1000,
      currentSlide?.durationMs ??
        activeBundle.manifest.rotation.defaultSlideDurationMs ??
        fallbackDurationMs,
    );

    const timerId = window.setTimeout(() => {
      const staged = stagedBundleRef.current;
      if (staged && staged.publicationId !== activeBundle.publicationId) {
        stagedBundleRef.current = null;
        const retired = activeBundle;
        setActiveBundle(staged);
        setSlideIndex(0);
        releaseSignageBundleUrls(retired);
        void pruneOldSignageCaches(staged.dcId, staged.publicationId);
        return;
      }

      setSlideIndex((prev) => (prev + 1) % activeBundle.slides.length);
    }, duration);

    return () => {
      window.clearTimeout(timerId);
    };
  }, [activeBundle, slideIndex, fallbackDurationMs]);

  // Release all blob ObjectURLs on unmount
  useEffect(() => {
    return () => {
      releaseSignageBundleUrls(stagedBundleRef.current);
      releaseSignageBundleUrls(activeBundleRef.current);
    };
  }, []);

  const currentSlide =
    activeBundle && activeBundle.slides.length > 0
      ? activeBundle.slides[slideIndex % activeBundle.slides.length] ?? null
      : null;

  return {
    activeBundle,
    currentSlide,
    slideIndex,
  };
}
