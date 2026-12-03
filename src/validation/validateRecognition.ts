import {
  ACCEPTED_IMAGE_MIME_TYPES,
  CHAR_LIMITS,
  MAX_NOMINEE_COUNT,
  MAX_PHOTO_FILE_SIZE_BYTES,
  MIN_NOMINEE_COUNT,
  type AcceptedImageMimeType,
  type NormalizedRecognitionData,
  type RecognitionSessionState,
  type ValidationError,
  type ValidationResult,
} from '../types/recognition';
import type { TemplateLayoutMode } from '../types/template';

const ACCEPTED_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'] as const;

export function isAcceptedImageMimeType(mime: string): mime is AcceptedImageMimeType {
  return (ACCEPTED_IMAGE_MIME_TYPES as readonly string[]).includes(mime.toLowerCase());
}

export function inferImageMimeType(file: { name: string; type: string }): AcceptedImageMimeType | null {
  const normalizedType = file.type.trim().toLowerCase();
  if (normalizedType === 'image/jpg') {
    return 'image/jpeg';
  }
  if (isAcceptedImageMimeType(normalizedType)) {
    return normalizedType;
  }
  const lowerName = file.name.trim().toLowerCase();
  if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) {
    return 'image/jpeg';
  }
  if (lowerName.endsWith('.png')) {
    return 'image/png';
  }
  if (lowerName.endsWith('.webp')) {
    return 'image/webp';
  }
  return null;
}

export interface PhotoFileValidationResult {
  valid: boolean;
  mimeType?: AcceptedImageMimeType;
  error?: string;
}

export function validatePhotoFile(file: {
  name: string;
  type: string;
  size: number;
}): PhotoFileValidationResult {
  if (!file || typeof file.size !== 'number' || file.size <= 0) {
    return { valid: false, error: 'The selected image file is empty.' };
  }

  if (file.size > MAX_PHOTO_FILE_SIZE_BYTES) {
    return {
      valid: false,
      error: `Image exceeds the ${Math.round(MAX_PHOTO_FILE_SIZE_BYTES / (1024 * 1024))} MB size limit.`,
    };
  }

  const mimeType = inferImageMimeType(file);
  if (!mimeType) {
    return {
      valid: false,
      error: `Unsupported image format. Please choose a ${ACCEPTED_EXTENSIONS.join(', ')} file.`,
    };
  }

  return { valid: true, mimeType };
}

export interface ValidateRecognitionOptions {
  layoutMode?: TemplateLayoutMode;
  maxNominees?: number;
}

export function validateRecognition(
  state: RecognitionSessionState,
  options: ValidateRecognitionOptions = {},
): ValidationResult {
  const layoutMode: TemplateLayoutMode = options.layoutMode ?? 'grid';
  const maxAllowed = options.maxNominees ?? (layoutMode === 'grid' ? 6 : MAX_NOMINEE_COUNT);

  const errors: ValidationError[] = [];
  const fieldErrors: Record<string, string> = {};

  const addError = (field: string, message: string): void => {
    errors.push({ field, message });
    if (!fieldErrors[field]) {
      fieldErrors[field] = message;
    }
  };

  if (
    state.nominees.length < MIN_NOMINEE_COUNT ||
    state.nominees.length > maxAllowed
  ) {
    addError(
      'nominees',
      `Between ${MIN_NOMINEE_COUNT} and ${maxAllowed} team member cards are allowed for this template.`,
    );
  }

  const trimmedPeriod = state.recognitionPeriod.trim();
  if (trimmedPeriod.length > CHAR_LIMITS.recognitionPeriod) {
    addError(
      'recognitionPeriod',
      `Recognition date / period must be ${CHAR_LIMITS.recognitionPeriod} characters or fewer.`,
    );
  }

  const normalizedNominees = state.nominees.map((nominee, idx) => {
    const trimmedName = nominee.name.trim();
    const trimmedLocation = nominee.location.trim();
    const trimmedRecognizedFor = nominee.recognizedFor.trim();
    const trimmedStory = nominee.story.trim();

    const nameKey = `nominee.${idx}.name`;
    if (trimmedName.length === 0) {
      addError(nameKey, `Team Member ${idx + 1} name is required.`);
    } else if (trimmedName.length > CHAR_LIMITS.nomineeName) {
      addError(
        nameKey,
        `Team Member ${idx + 1} name must be ${CHAR_LIMITS.nomineeName} characters or fewer.`,
      );
    }

    if (trimmedLocation.length > CHAR_LIMITS.nomineeLocation) {
      addError(
        `nominee.${idx}.location`,
        `Team Member ${idx + 1} location must be ${CHAR_LIMITS.nomineeLocation} characters or fewer.`,
      );
    }

    if (layoutMode === 'card-deck') {
      if (trimmedRecognizedFor.length === 0) {
        addError(
          `nominee.${idx}.recognizedFor`,
          `Team Member ${idx + 1} "Recognized for" value is required.`,
        );
      } else if (trimmedRecognizedFor.length > CHAR_LIMITS.category) {
        addError(
          `nominee.${idx}.recognizedFor`,
          `Team Member ${idx + 1} "Recognized for" must be ${CHAR_LIMITS.category} characters or fewer.`,
        );
      }

      if (trimmedStory.length === 0) {
        addError(
          `nominee.${idx}.story`,
          `Team Member ${idx + 1} recognition story is required.`,
        );
      } else if (trimmedStory.length > CHAR_LIMITS.summary) {
        addError(
          `nominee.${idx}.story`,
          `Team Member ${idx + 1} recognition story must be ${CHAR_LIMITS.summary} characters or fewer.`,
        );
      }
    }

    return {
      slotIndex: idx,
      name: trimmedName,
      photo: nominee.photo ? nominee.photo.source : null,
      location: trimmedLocation,
      recognizedFor: trimmedRecognizedFor,
      story: trimmedStory,
    };
  });

  const trimmedStore = state.winnerStoreDepartment.trim();
  if (trimmedStore.length > CHAR_LIMITS.storeDepartment) {
    addError(
      'winnerStoreDepartment',
      `Store / Department must be ${CHAR_LIMITS.storeDepartment} characters or fewer.`,
    );
  }

  let normalizedWinner: NormalizedRecognitionData['winner'] = null;

  if (state.includeWinnerSlide) {
    if (
      state.winnerIndex === null ||
      !Number.isInteger(state.winnerIndex) ||
      state.winnerIndex < 0 ||
      state.winnerIndex >= normalizedNominees.length
    ) {
      addError('winnerIndex', 'Select one of the nominees as the Monthly Winner.');
    }

    const winnerNominee =
      state.winnerIndex !== null ? normalizedNominees[state.winnerIndex] ?? null : null;

    // In Card View, winner automatically inherits Recognized For & Story from their card unless overridden
    const effectiveCategory =
      state.winnerCategory.trim() ||
      (layoutMode === 'card-deck' ? winnerNominee?.recognizedFor ?? '' : '');
    const effectiveSummary =
      state.winnerSummary.trim() ||
      (layoutMode === 'card-deck' ? winnerNominee?.story ?? '' : '');

    if (effectiveCategory.length === 0) {
      addError('winnerCategory', 'Recognized for is required.');
    } else if (effectiveCategory.length > CHAR_LIMITS.category) {
      addError(
        'winnerCategory',
        `Recognized for must be ${CHAR_LIMITS.category} characters or fewer.`,
      );
    }

    if (effectiveSummary.length === 0) {
      addError('winnerSummary', 'Recognition summary is required.');
    } else if (effectiveSummary.length > CHAR_LIMITS.summary) {
      addError(
        'winnerSummary',
        `Recognition summary must be ${CHAR_LIMITS.summary} characters or fewer.`,
      );
    }

    if (winnerNominee) {
      normalizedWinner = {
        slotIndex: winnerNominee.slotIndex,
        name: winnerNominee.name,
        photo: winnerNominee.photo,
        location: winnerNominee.location || trimmedStore,
        storeDepartment: trimmedStore || winnerNominee.location,
        category: effectiveCategory,
        summary: effectiveSummary,
      };
    }
  }

  if (errors.length > 0) {
    return {
      valid: false,
      errors,
      fieldErrors,
      normalized: null,
    };
  }

  const normalized: NormalizedRecognitionData = {
    recognitionPeriod: trimmedPeriod.length > 0 ? trimmedPeriod : undefined,
    includeWinnerSlide: state.includeWinnerSlide,
    nominees: normalizedNominees,
    winner: normalizedWinner,
  };

  return {
    valid: true,
    errors: [],
    fieldErrors: {},
    normalized,
  };
}
