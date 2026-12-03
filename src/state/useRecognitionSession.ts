import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { parseRecognitionJson } from '../import/jsonImporter';
import { processPhotoUrl, releaseUploadedPhoto } from '../media/photoProcessor';
import {
  DEFAULT_NOMINEE_COUNT,
  MAX_NOMINEE_COUNT,
  MIN_NOMINEE_COUNT,
  type AppView,
  type NomineeInput,
  type RecognitionSessionState,
  type UploadedPhoto,
  type ValidationResult,
} from '../types/recognition';
import type { TemplateLayoutMode } from '../types/template';
import { validateRecognition } from '../validation/validateRecognition';

export function createEmptyNominee(index: number): NomineeInput {
  return {
    id: `nominee-${index + 1}`,
    name: '',
    photo: null,
    location: '',
    recognizedFor: '',
    story: '',
  };
}

export function createInitialNominees(count: number = DEFAULT_NOMINEE_COUNT): NomineeInput[] {
  return Array.from({ length: count }, (_, i) => createEmptyNominee(i));
}

export function clampCardCount(count: number, max: number = MAX_NOMINEE_COUNT): number {
  if (!Number.isFinite(count)) {
    return MIN_NOMINEE_COUNT;
  }
  return Math.min(max, Math.max(MIN_NOMINEE_COUNT, Math.round(count)));
}

export function createInitialSessionState(
  templateId = 'bjs-spotlight',
  cardCount: number = DEFAULT_NOMINEE_COUNT,
): RecognitionSessionState {
  return {
    selectedTemplateId: templateId,
    recognitionPeriod: '',
    cardCount,
    includeWinnerSlide: true,
    nominees: createInitialNominees(cardCount),
    winnerIndex: null,
    winnerStoreDepartment: '',
    winnerCategory: '',
    winnerSummary: '',
  };
}

export function hasUnsavedRecognitionContent(state: RecognitionSessionState): boolean {
  return (
    state.recognitionPeriod.trim().length > 0 ||
    state.winnerIndex !== null ||
    state.winnerStoreDepartment.trim().length > 0 ||
    state.winnerCategory.trim().length > 0 ||
    state.winnerSummary.trim().length > 0 ||
    state.nominees.some(
      (n) =>
        n.name.trim().length > 0 ||
        n.photo !== null ||
        n.location.trim().length > 0 ||
        n.recognizedFor.trim().length > 0 ||
        n.story.trim().length > 0,
    )
  );
}

export interface JsonImportSummary {
  populatedNominees: number;
  photoUrlsRequested: number;
  photoUrlsLoaded: number;
  warnings: string[];
}

export interface TemplateConstraints {
  layoutMode: TemplateLayoutMode;
  maxNominees: number;
  defaultNominees: number;
}

export type NomineeTextField = 'name' | 'location' | 'recognizedFor' | 'story';

export interface RecognitionSessionController {
  state: RecognitionSessionState;
  view: AppView;
  showValidation: boolean;
  validation: ValidationResult;
  photoErrors: Record<number, string>;
  nomineeUrlDrafts: string[];
  hasContent: boolean;
  constraints: TemplateConstraints;
  setView: (view: AppView) => void;
  applyTemplate: (templateId: string, constraints: TemplateConstraints) => void;
  setRecognitionPeriod: (value: string) => void;
  setCardCount: (count: number) => void;
  setIncludeWinnerSlide: (include: boolean) => void;
  setNomineeField: (index: number, field: NomineeTextField, value: string) => void;
  setNomineeName: (index: number, name: string) => void;
  setNomineePhoto: (index: number, photo: UploadedPhoto | null) => void;
  setNomineePhotoError: (index: number, error: string | null) => void;
  setNomineeUrlDraft: (index: number, value: string) => void;
  setWinnerIndex: (index: number) => void;
  setWinnerStoreDepartment: (value: string) => void;
  setWinnerCategory: (value: string) => void;
  setWinnerSummary: (value: string) => void;
  importFromJsonText: (rawText: string, availableTemplateIds?: string[]) => Promise<JsonImportSummary>;
  attemptPreview: () => boolean;
  resetSession: () => void;
}

const GRID_CONSTRAINTS: TemplateConstraints = {
  layoutMode: 'grid',
  maxNominees: 6,
  defaultNominees: 6,
};

export function useRecognitionSession(defaultTemplateId = 'bjs-spotlight'): RecognitionSessionController {
  const [constraints, setConstraints] = useState<TemplateConstraints>(GRID_CONSTRAINTS);
  const [state, setState] = useState<RecognitionSessionState>(() =>
    createInitialSessionState(defaultTemplateId, GRID_CONSTRAINTS.defaultNominees),
  );
  const [view, setView] = useState<AppView>('builder');
  const [showValidation, setShowValidation] = useState(false);
  const [photoErrors, setPhotoErrors] = useState<Record<number, string>>({});
  const [nomineeUrlDrafts, setNomineeUrlDrafts] = useState<string[]>(() =>
    Array.from({ length: GRID_CONSTRAINTS.defaultNominees }, () => ''),
  );

  const sessionGenerationRef = useRef(0);
  const activePhotosRef = useRef<Array<UploadedPhoto | null>>([]);
  activePhotosRef.current = state.nominees.map((n) => n.photo);

  useEffect(() => {
    return () => {
      sessionGenerationRef.current += 1;
      for (const photo of activePhotosRef.current) {
        releaseUploadedPhoto(photo);
      }
    };
  }, []);

  const validation = useMemo(
    () =>
      validateRecognition(state, {
        layoutMode: constraints.layoutMode,
        maxNominees: constraints.maxNominees,
      }),
    [state, constraints],
  );
  const hasContent = useMemo(() => hasUnsavedRecognitionContent(state), [state]);

  const resizeNominees = useCallback((target: number) => {
    setState((prev) => {
      if (target === prev.nominees.length) {
        return { ...prev, cardCount: target };
      }
      let nominees: NomineeInput[];
      if (target < prev.nominees.length) {
        for (const removed of prev.nominees.slice(target)) {
          releaseUploadedPhoto(removed.photo);
        }
        nominees = prev.nominees.slice(0, target);
      } else {
        nominees = [
          ...prev.nominees,
          ...Array.from({ length: target - prev.nominees.length }, (_, i) =>
            createEmptyNominee(prev.nominees.length + i),
          ),
        ];
      }
      const winnerIndex =
        prev.winnerIndex !== null && prev.winnerIndex >= target ? null : prev.winnerIndex;
      return { ...prev, cardCount: target, nominees, winnerIndex };
    });
    setNomineeUrlDrafts((prev) =>
      target <= prev.length
        ? prev.slice(0, target)
        : [...prev, ...Array.from({ length: target - prev.length }, () => '')],
    );
    setPhotoErrors((prev) => {
      const next: Record<number, string> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (Number(k) < target) {
          next[Number(k)] = v;
        }
      }
      return next;
    });
  }, []);

  const applyTemplate = useCallback(
    (templateId: string, nextConstraints: TemplateConstraints) => {
      setConstraints(nextConstraints);
      setState((prev) => ({ ...prev, selectedTemplateId: templateId }));
      // Grid templates are fixed-size; card decks keep current count within limits
      const target =
        nextConstraints.layoutMode === 'grid'
          ? nextConstraints.maxNominees
          : clampCardCount(state.nominees.length, nextConstraints.maxNominees);
      resizeNominees(target);
    },
    [resizeNominees, state.nominees.length],
  );

  const setCardCount = useCallback(
    (count: number) => {
      if (constraints.layoutMode === 'grid') {
        return;
      }
      resizeNominees(clampCardCount(count, constraints.maxNominees));
    },
    [constraints, resizeNominees],
  );

  const setIncludeWinnerSlide = useCallback((include: boolean) => {
    setState((prev) => ({ ...prev, includeWinnerSlide: include }));
  }, []);

  const setRecognitionPeriod = useCallback((value: string) => {
    setState((prev) => ({ ...prev, recognitionPeriod: value }));
  }, []);

  const setNomineeField = useCallback((index: number, field: NomineeTextField, value: string) => {
    setState((prev) => ({
      ...prev,
      nominees: prev.nominees.map((n, i) => (i === index ? { ...n, [field]: value } : n)),
    }));
  }, []);

  const setNomineeName = useCallback(
    (index: number, name: string) => setNomineeField(index, 'name', name),
    [setNomineeField],
  );

  const setNomineeUrlDraft = useCallback((index: number, value: string) => {
    setNomineeUrlDrafts((prev) => prev.map((u, i) => (i === index ? value : u)));
  }, []);

  const setNomineePhoto = useCallback((index: number, photo: UploadedPhoto | null) => {
    setState((prev) => {
      const existing = prev.nominees[index]?.photo ?? null;
      if (existing && existing !== photo) {
        releaseUploadedPhoto(existing);
      }
      return {
        ...prev,
        nominees: prev.nominees.map((n, i) => (i === index ? { ...n, photo } : n)),
      };
    });
    setNomineeUrlDrafts((prev) => prev.map((u, i) => (i === index ? photo?.sourceUrl ?? '' : u)));
    setPhotoErrors((prev) => {
      if (!(index in prev)) {
        return prev;
      }
      const next = { ...prev };
      delete next[index];
      return next;
    });
  }, []);

  const setNomineePhotoError = useCallback((index: number, error: string | null) => {
    setPhotoErrors((prev) => {
      const next = { ...prev };
      if (error) {
        next[index] = error;
      } else {
        delete next[index];
      }
      return next;
    });
  }, []);

  const setWinnerIndex = useCallback((index: number) => {
    setState((prev) => ({ ...prev, winnerIndex: index, includeWinnerSlide: true }));
  }, []);

  const setWinnerStoreDepartment = useCallback((value: string) => {
    setState((prev) => ({ ...prev, winnerStoreDepartment: value }));
  }, []);

  const setWinnerCategory = useCallback((value: string) => {
    setState((prev) => ({ ...prev, winnerCategory: value }));
  }, []);

  const setWinnerSummary = useCallback((value: string) => {
    setState((prev) => ({ ...prev, winnerSummary: value }));
  }, []);

  const importFromJsonText = useCallback(
    async (rawText: string, availableTemplateIds?: string[]): Promise<JsonImportSummary> => {
      const draft = parseRecognitionJson(rawText, constraints.maxNominees);
      const generation = ++sessionGenerationRef.current;

      const count =
        constraints.layoutMode === 'grid'
          ? constraints.maxNominees
          : clampCardCount(draft.nominees.length, constraints.maxNominees);

      setState((prev) => {
        for (const n of prev.nominees) {
          releaseUploadedPhoto(n.photo);
        }
        const nominees = Array.from({ length: count }, (_, i): NomineeInput => {
          const src = draft.nominees[i];
          return {
            ...createEmptyNominee(i),
            name: src?.name ?? '',
            location: src?.location ?? '',
            recognizedFor: src?.recognizedFor ?? '',
            story: src?.story ?? '',
          };
        });
        const templateId =
          draft.selectedTemplateId &&
          (!availableTemplateIds || availableTemplateIds.includes(draft.selectedTemplateId)) &&
          draft.selectedTemplateId === prev.selectedTemplateId
            ? draft.selectedTemplateId
            : prev.selectedTemplateId;
        return {
          selectedTemplateId: templateId,
          recognitionPeriod: draft.recognitionPeriod ?? '',
          cardCount: count,
          includeWinnerSlide: draft.includeWinnerSlide,
          nominees,
          winnerIndex:
            draft.winnerIndex !== null && draft.winnerIndex < count ? draft.winnerIndex : null,
          winnerStoreDepartment: draft.winnerStoreDepartment ?? '',
          winnerCategory: draft.winnerCategory ?? '',
          winnerSummary: draft.winnerSummary ?? '',
        };
      });

      setNomineeUrlDrafts(Array.from({ length: count }, (_, i) => draft.nominees[i]?.photoUrl ?? ''));
      setPhotoErrors({});
      setShowValidation(false);
      setView('builder');

      const warnings = [...draft.warnings];
      if (
        draft.selectedTemplateId &&
        availableTemplateIds?.includes(draft.selectedTemplateId) &&
        draft.selectedTemplateId !== state.selectedTemplateId
      ) {
        warnings.push(
          `JSON targets template "${draft.selectedTemplateId}". Switch templates first if you want that layout.`,
        );
      }

      const urlJobs = draft.nominees
        .slice(0, count)
        .map((entry, index) => ({ index, photoUrl: entry.photoUrl }))
        .filter((j): j is { index: number; photoUrl: string } => Boolean(j.photoUrl));

      let photoUrlsLoaded = 0;
      await Promise.all(
        urlJobs.map(async ({ index, photoUrl }) => {
          try {
            const photo = await processPhotoUrl(photoUrl);
            if (sessionGenerationRef.current !== generation) {
              releaseUploadedPhoto(photo);
              return;
            }
            photoUrlsLoaded += 1;
            setState((prev) => ({
              ...prev,
              nominees: prev.nominees.map((n, i) => (i === index ? { ...n, photo } : n)),
            }));
          } catch (error) {
            if (sessionGenerationRef.current !== generation) {
              return;
            }
            setNomineePhotoError(index, error instanceof Error ? error.message : 'Unable to load image from URL.');
            warnings.push(`Card ${index + 1} photo URL failed to load.`);
          }
        }),
      );

      return {
        populatedNominees: draft.nominees.slice(0, count).filter((n) => n.name.trim()).length,
        photoUrlsRequested: urlJobs.length,
        photoUrlsLoaded,
        warnings,
      };
    },
    [constraints, setNomineePhotoError, state.selectedTemplateId],
  );

  const attemptPreview = useCallback((): boolean => {
    setShowValidation(true);
    if (validation.valid) {
      setView('preview');
      return true;
    }
    return false;
  }, [validation.valid]);

  const resetSession = useCallback(() => {
    sessionGenerationRef.current += 1;
    const count = constraints.defaultNominees;
    setState((prev) => {
      for (const n of prev.nominees) {
        releaseUploadedPhoto(n.photo);
      }
      return createInitialSessionState(prev.selectedTemplateId, count);
    });
    setNomineeUrlDrafts(Array.from({ length: count }, () => ''));
    setPhotoErrors({});
    setShowValidation(false);
    setView('builder');
  }, [constraints.defaultNominees]);

  return {
    state,
    view,
    showValidation,
    validation,
    photoErrors,
    nomineeUrlDrafts,
    hasContent,
    constraints,
    setView,
    applyTemplate,
    setRecognitionPeriod,
    setCardCount,
    setIncludeWinnerSlide,
    setNomineeField,
    setNomineeName,
    setNomineePhoto,
    setNomineePhotoError,
    setNomineeUrlDraft,
    setWinnerIndex,
    setWinnerStoreDepartment,
    setWinnerCategory,
    setWinnerSummary,
    importFromJsonText,
    attemptPreview,
    resetSession,
  };
}
