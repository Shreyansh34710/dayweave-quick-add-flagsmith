import { formatIsoLocalDate } from '../features/today/dateUtils.ts';
import {
  isValidPlannerDocument,
  isValidPlannerDocumentV1,
  migrateV1ToV2,
  normalizeV2Document,
} from './storage.ts';
import type { PlannerDocument } from './types.ts';

export const DAYWEAVE_BACKUP_APP = 'DayWeave';
export const DAYWEAVE_BACKUP_KIND = 'dayweave-backup';
export const DAYWEAVE_BACKUP_FORMAT_VERSION = 1;

export interface DayWeaveBackupFile {
  app: typeof DAYWEAVE_BACKUP_APP;
  kind: typeof DAYWEAVE_BACKUP_KIND;
  backupFormatVersion: typeof DAYWEAVE_BACKUP_FORMAT_VERSION;
  exportedAt: string;
  document: PlannerDocument;
}

export interface BackupPreviewSummary {
  formatLabel: string;
  exportedAt: string | null;
  timeZone: string;
  itemCount: number;
  fixedEventCount: number;
  flexibleTaskCount: number;
  revisionCount: number;
  dateCount: number;
  completedBlockCount: number;
  skippedBlockCount: number;
  rescheduledBlockCount: number;
  document: PlannerDocument;
}

export type BackupParseResult =
  | { ok: true; summary: BackupPreviewSummary }
  | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function buildBackupFilename(date: Date = new Date()): string {
  return `dayweave-backup-${formatIsoLocalDate(date)}.json`;
}

export function createBackupPayload(
  document: PlannerDocument,
  exportedAt: string = new Date().toISOString()
): DayWeaveBackupFile {
  return {
    app: DAYWEAVE_BACKUP_APP,
    kind: DAYWEAVE_BACKUP_KIND,
    backupFormatVersion: DAYWEAVE_BACKUP_FORMAT_VERSION,
    exportedAt,
    document: normalizeV2Document({
      ...document,
      version: 2,
    }),
  };
}

export function serializeBackup(
  document: PlannerDocument,
  exportedAt: string = new Date().toISOString()
): string {
  return JSON.stringify(createBackupPayload(document, exportedAt), null, 2);
}

function summarizeDocument(
  document: PlannerDocument,
  formatLabel: string,
  exportedAt: string | null
): BackupPreviewSummary {
  let fixedEventCount = 0;
  let flexibleTaskCount = 0;
  for (const item of document.items) {
    if (item.kind === 'fixed_event') fixedEventCount += 1;
    else flexibleTaskCount += 1;
  }

  let revisionCount = 0;
  let completedBlockCount = 0;
  let skippedBlockCount = 0;
  let rescheduledBlockCount = 0;
  const dateEntries = Object.values(document.plansByDate);

  for (const revisions of dateEntries) {
    revisionCount += revisions.length;
    for (const plan of revisions) {
      rescheduledBlockCount += plan.rescheduledBlocks.length;
      for (const block of plan.blocks) {
        if (block.status === 'completed') completedBlockCount += 1;
        else if (block.status === 'skipped') skippedBlockCount += 1;
      }
    }
  }

  return {
    formatLabel,
    exportedAt,
    timeZone: document.timeZone,
    itemCount: document.items.length,
    fixedEventCount,
    flexibleTaskCount,
    revisionCount,
    dateCount: dateEntries.filter((r) => r.length > 0).length,
    completedBlockCount,
    skippedBlockCount,
    rescheduledBlockCount,
    document,
  };
}

/**
 * Parses, validates, and normalizes a DayWeave backup file (or raw v1/v2 planner document)
 * without touching current stored data.
 */
export function parseAndValidateBackup(rawText: string): BackupParseResult {
  if (rawText.trim() === '') {
    return {
      ok: false,
      error: 'The selected file is empty. Choose a valid DayWeave JSON backup.',
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      error:
        'The selected file could not be parsed as JSON. Ensure it is an unmodified DayWeave backup file.',
    };
  }

  if (!isRecord(parsed)) {
    return {
      ok: false,
      error:
        'Unrecognized file structure. Expected a DayWeave JSON backup object.',
    };
  }

  // 1. Standard DayWeave backup envelope
  const looksLikeEnvelope =
    parsed.app === DAYWEAVE_BACKUP_APP ||
    parsed.kind === DAYWEAVE_BACKUP_KIND ||
    'backupFormatVersion' in parsed ||
    'document' in parsed;

  if (looksLikeEnvelope) {
    if (
      parsed.app !== DAYWEAVE_BACKUP_APP ||
      parsed.kind !== DAYWEAVE_BACKUP_KIND
    ) {
      return {
        ok: false,
        error:
          'This JSON file is not a DayWeave backup (missing DayWeave backup identifier).',
      };
    }

    if (parsed.backupFormatVersion !== DAYWEAVE_BACKUP_FORMAT_VERSION) {
      return {
        ok: false,
        error: `Unsupported DayWeave backup format version (${String(parsed.backupFormatVersion)}). This build supports format version ${DAYWEAVE_BACKUP_FORMAT_VERSION}.`,
      };
    }

    const exportedAt =
      typeof parsed.exportedAt === 'string' && parsed.exportedAt.trim() !== ''
        ? parsed.exportedAt
        : null;

    if (isValidPlannerDocument(parsed.document)) {
      return {
        ok: true,
        summary: summarizeDocument(
          normalizeV2Document(parsed.document),
          'DayWeave Backup (v2 planner)',
          exportedAt
        ),
      };
    }

    if (isValidPlannerDocumentV1(parsed.document)) {
      return {
        ok: true,
        summary: summarizeDocument(
          migrateV1ToV2(parsed.document),
          'DayWeave Backup (legacy v1 migrated to v2)',
          exportedAt
        ),
      };
    }

    if (isRecord(parsed.document) && 'version' in parsed.document) {
      const docVersion = parsed.document.version;
      if (docVersion !== 1 && docVersion !== 2) {
        return {
          ok: false,
          error: `Unsupported planner document version (${String(docVersion)}) inside this backup.`,
        };
      }
    }

    return {
      ok: false,
      error:
        'The backup file contains invalid or incomplete DayWeave planner data.',
    };
  }

  // 2. Direct PlannerDocument JSON (v2 or legacy v1)
  if (isValidPlannerDocument(parsed)) {
    return {
      ok: true,
      summary: summarizeDocument(
        normalizeV2Document(parsed),
        'DayWeave Planner Document (v2)',
        null
      ),
    };
  }

  if (isValidPlannerDocumentV1(parsed)) {
    return {
      ok: true,
      summary: summarizeDocument(
        migrateV1ToV2(parsed),
        'Legacy DayWeave Planner Document (v1 migrated to v2)',
        null
      ),
    };
  }

  if ('version' in parsed && parsed.version !== 1 && parsed.version !== 2) {
    return {
      ok: false,
      error: `Unsupported DayWeave planner version (${String(parsed.version)}).`,
    };
  }

  return {
    ok: false,
    error:
      'Unrecognized JSON file. Select a valid DayWeave backup (.json) exported from DayWeave.',
  };
}
