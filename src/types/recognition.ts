export const MIN_NOMINEE_COUNT = 1 as const;
export const DEFAULT_NOMINEE_COUNT = 6 as const;
export const MAX_NOMINEE_COUNT = 12 as const;
export const NOMINEE_COUNT = 6 as const;

export const CHAR_LIMITS = {
  nomineeName: 40,
  nomineeLocation: 32,
  recognitionPeriod: 32,
  storeDepartment: 48,
  category: 48,
  summary: 260,
} as const;

export const ACCEPTED_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export type AcceptedImageMimeType = (typeof ACCEPTED_IMAGE_MIME_TYPES)[number];

export const MAX_PHOTO_FILE_SIZE_BYTES = 15 * 1024 * 1024; // 15 MB

export type DecodedImageSource = ImageBitmap | HTMLImageElement;

export interface UploadedPhoto {
  fileName: string;
  mimeType: AcceptedImageMimeType | 'image/url';
  objectUrl: string;
  sourceUrl?: string;
  corsRestricted?: boolean;
  source: DecodedImageSource;
  naturalWidth: number;
  naturalHeight: number;
}

export interface NomineeInput {
  id: string;
  name: string;
  photo: UploadedPhoto | null;
  location: string;
  recognizedFor: string;
  story: string;
}

export interface RecognitionSessionState {
  selectedTemplateId: string;
  recognitionPeriod: string;
  cardCount: number;
  includeWinnerSlide: boolean;
  nominees: NomineeInput[];
  winnerIndex: number | null;
  winnerStoreDepartment: string;
  winnerCategory: string;
  winnerSummary: string;
}

export interface NormalizedNominee {
  slotIndex: number;
  name: string;
  photo: DecodedImageSource | null;
  location: string;
  recognizedFor: string;
  story: string;
}

export interface NormalizedWinner {
  slotIndex: number;
  name: string;
  photo: DecodedImageSource | null;
  location: string;
  storeDepartment: string;
  category: string;
  summary: string;
}

export interface NormalizedRecognitionData {
  recognitionPeriod?: string;
  includeWinnerSlide: boolean;
  nominees: ReadonlyArray<NormalizedNominee>;
  winner: NormalizedWinner | null;
}

export interface ValidationError {
  field: string;
  message: string;
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationError[];
  fieldErrors: Record<string, string>;
  normalized: NormalizedRecognitionData | null;
}

export type AppView = 'builder' | 'preview' | 'publications';
