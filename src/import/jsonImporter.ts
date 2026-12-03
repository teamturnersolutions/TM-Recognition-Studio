import { MAX_NOMINEE_COUNT, MIN_NOMINEE_COUNT } from '../types/recognition';
import type { TemplateLayoutMode } from '../types/template';

export interface ImportedNomineeDraft {
  name: string;
  photoUrl?: string;
  location?: string;
  recognizedFor?: string;
  story?: string;
}

export interface ImportedRecognitionDraft {
  selectedTemplateId?: string;
  recognitionPeriod?: string;
  cardCount: number;
  includeWinnerSlide: boolean;
  nominees: ImportedNomineeDraft[];
  winnerIndex: number | null;
  winnerStoreDepartment?: string;
  winnerCategory?: string;
  winnerSummary?: string;
  warnings: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(...candidates: unknown[]): string | undefined {
  for (const candidate of candidates) {
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim();
      if (trimmed.length > 0) {
        return trimmed;
      }
    }
  }
  return undefined;
}

function parseNomineeEntry(entry: unknown): ImportedNomineeDraft {
  if (typeof entry === 'string') {
    return { name: entry.trim() };
  }
  if (isRecord(entry)) {
    const name = readString(entry.name, entry.fullName, entry.teamMemberName) ?? '';
    const photoUrl = readString(entry.photoUrl, entry.photo, entry.imageUrl, entry.avatarUrl);
    const location = readString(entry.location, entry.site, entry.club, entry.dc, entry.storeDepartment);
    const recognizedFor = readString(entry.recognizedFor, entry.value, entry.category);
    const story = readString(entry.story, entry.recognitionStory, entry.summary, entry.highlight);
    return {
      name,
      ...(photoUrl ? { photoUrl } : {}),
      ...(location ? { location } : {}),
      ...(recognizedFor ? { recognizedFor } : {}),
      ...(story ? { story } : {}),
    };
  }
  return { name: '' };
}

export function parseRecognitionJson(
  rawText: string,
  maxNominees: number = MAX_NOMINEE_COUNT,
): ImportedRecognitionDraft {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Invalid JSON file. Please check the file syntax and try again.');
  }

  if (!isRecord(parsed)) {
    throw new Error('Recognition JSON must contain a top-level object.');
  }

  const warnings: string[] = [];
  const rawNominees = Array.isArray(parsed.nominees) ? parsed.nominees : null;
  if (!rawNominees || rawNominees.length === 0) {
    throw new Error(`JSON must include a non-empty "nominees" array (1 to ${maxNominees} entries).`);
  }

  const limit = Math.max(MIN_NOMINEE_COUNT, maxNominees);
  if (rawNominees.length > limit) {
    warnings.push(
      `JSON contained ${rawNominees.length} nominees; only the first ${limit} were loaded for this template.`,
    );
  }

  const count = Math.min(rawNominees.length, limit);
  const nominees: ImportedNomineeDraft[] = [];
  for (let i = 0; i < count; i++) {
    nominees.push(parseNomineeEntry(rawNominees[i]));
  }

  const winnerObj = isRecord(parsed.winner) ? parsed.winner : undefined;

  let winnerIndex: number | null = null;
  const zeroBased = parsed.winnerIndex ?? winnerObj?.index;
  const oneBased = parsed.winnerSlot ?? winnerObj?.slot;
  const winnerName = readString(parsed.winnerName, winnerObj?.name);

  if (typeof zeroBased === 'number' && Number.isInteger(zeroBased) && zeroBased >= 0 && zeroBased < nominees.length) {
    winnerIndex = zeroBased;
  } else if (typeof oneBased === 'number' && Number.isInteger(oneBased) && oneBased >= 1 && oneBased <= nominees.length) {
    winnerIndex = oneBased - 1;
  } else if (winnerName) {
    const matched = nominees.findIndex((n) => n.name.toLowerCase() === winnerName.toLowerCase());
    if (matched >= 0) {
      winnerIndex = matched;
    } else {
      warnings.push(
        `Winner name "${winnerName}" did not match any loaded nominee; please select the winner below.`,
      );
    }
  }

  const recognitionPeriod = readString(parsed.recognitionPeriod, parsed.period, parsed.date);
  const selectedTemplateId = readString(parsed.selectedTemplateId, parsed.templateId);
  const winnerStoreDepartment = readString(parsed.winnerStoreDepartment, parsed.storeDepartment, winnerObj?.storeDepartment);
  const winnerCategory = readString(parsed.recognizedFor, parsed.winnerCategory, parsed.category, winnerObj?.recognizedFor, winnerObj?.category);
  const winnerSummary = readString(parsed.recognitionSummary, parsed.winnerSummary, parsed.summary, winnerObj?.recognitionSummary, winnerObj?.summary);

  const includeWinnerSlide =
    typeof parsed.includeWinnerSlide === 'boolean'
      ? parsed.includeWinnerSlide
      : winnerIndex !== null || Boolean(winnerCategory) || Boolean(winnerSummary);

  return {
    selectedTemplateId,
    recognitionPeriod,
    cardCount: nominees.length,
    includeWinnerSlide,
    nominees,
    winnerIndex: includeWinnerSlide ? winnerIndex : null,
    winnerStoreDepartment,
    winnerCategory,
    winnerSummary,
    warnings,
  };
}

export function buildSampleRecognitionJson(layoutMode: TemplateLayoutMode = 'card-deck'): string {
  if (layoutMode === 'card-deck') {
    const sample = {
      templateId: 'bjs-spotlight-cards',
      recognitionPeriod: 'November 2026',
      includeWinnerSlide: true,
      nominees: [
        { name: 'Neil Terhune', location: 'DC 546', recognizedFor: 'Drive for Results', story: 'Took the time to sweep out dock plates', photoUrl: '' },
        { name: 'Elena Rostova', location: 'Club #104', recognizedFor: 'Go the Extra Mile', story: 'Stayed late to train two new front-end associates ahead of a busy weekend.', photoUrl: '' },
        { name: 'Caleb Okafor', location: 'DC 546', recognizedFor: 'Own the Outcome', story: 'Reorganized outbound staging lanes to cut loading turnaround time by 15%.', photoUrl: '' },
        { name: 'Priya Nair', location: 'Club #205', recognizedFor: 'Lead by Example', story: 'Consistently greets every member with warmth and resolves escalations with care.', photoUrl: '' },
      ],
      winnerIndex: 0,
    };
    return `${JSON.stringify(sample, null, 2)}\n`;
  }

  const sample = {
    templateId: 'bjs-spotlight',
    recognitionPeriod: 'November 2026',
    includeWinnerSlide: true,
    nominees: [
      { name: 'Caleb Okafor', photoUrl: '' },
      { name: 'Daniel Kowalski', photoUrl: '' },
      { name: 'Devon Gallagher', photoUrl: '' },
      { name: 'Elena Rostova', photoUrl: '' },
      { name: 'Marcus Vance', photoUrl: '' },
      { name: 'Priya Nair', photoUrl: '' },
    ],
    winnerIndex: 4,
    recognizedFor: 'Go the Extra Mile',
    recognitionSummary:
      'Consistently supports teammates during peak weekend hours and delivers warm, efficient checkout service to every BJ’s member.',
  };
  return `${JSON.stringify(sample, null, 2)}\n`;
}
