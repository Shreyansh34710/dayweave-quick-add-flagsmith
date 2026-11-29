import {
  createDefaultPlannerDocument,
  getBrowserTimeZone,
} from './defaults.ts';
import type {
  DayPlan,
  DelayRecoveryContext,
  FixedEventItem,
  FlexibleTaskItem,
  PlannerDocument,
  PlannerDocumentV1,
  PlannerItem,
  PlannerPreferences,
  RecurringBlock,
  ScheduleConflict,
  ScheduledBlock,
  UnscheduledTask,
} from './types.ts';
import {
  isValidClockTime,
  isValidIsoDate,
  parseClockTimeMinutes,
} from './validation.ts';

export const PLANNER_V1_STORAGE_KEY = 'dayweave.planner.v1';
export const PLANNER_STORAGE_KEY = 'dayweave.planner.v2';
export const PLANNER_UNREADABLE_BACKUP_PREFIX = 'dayweave.planner.v2.unreadable';
export const PLANNER_WRITE_LOCK_NAME = 'dayweave.planner.v2.write';

export const STALE_SAVE_ERROR_MESSAGE =
  'Another tab updated your saved DayWeave data after this tab loaded. Reload this tab before saving so newer changes are not overwritten; your unsaved form inputs remain intact.';
export const CROSS_TAB_UPDATE_WARNING =
  'Another DayWeave tab saved newer changes. Reload this tab to get the latest schedule before making edits.';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface LockManagerLike {
  request<T>(name: string, callback: () => Promise<T> | T): Promise<T>;
}

export type StorageLoadResult =
  | { status: 'empty'; document: PlannerDocument; rawStoredValue: null }
  | {
      status: 'loaded';
      document: PlannerDocument;
      rawStoredValue: string | null;
      migratedFromV1?: boolean;
    }
  | {
      status: 'corrupted';
      document: PlannerDocument;
      rawCorruptedValue: string;
      rawStoredValue: string | null;
      error: string;
    }
  | {
      status: 'unavailable';
      document: PlannerDocument;
      rawStoredValue: null;
      error: string;
    };

export type StorageSaveResult =
  | { ok: true; backedUpCorruptedKey?: string; savedRaw: string }
  | { ok: false; error: string; stale?: boolean };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidManualSource(value: unknown): boolean {
  return (
    isRecord(value) && value.app === 'manual' && value.externalId === null
  );
}

function isValidRecurringBlock(value: unknown): value is RecurringBlock {
  if (!isRecord(value)) return false;
  if (typeof value.id !== 'string' || value.id.trim() === '') return false;
  if (typeof value.title !== 'string' || value.title.trim() === '') return false;
  if (typeof value.startTime !== 'string' || typeof value.endTime !== 'string') {
    return false;
  }
  const start = parseClockTimeMinutes(value.startTime);
  const end = parseClockTimeMinutes(value.endTime);
  if (start === null || end === null || end <= start) return false;
  if (typeof value.enabled !== 'boolean') return false;
  return true;
}

function isValidPreferences(value: unknown): value is PlannerPreferences {
  if (!isRecord(value)) return false;
  if (
    typeof value.wakeTime !== 'string' ||
    typeof value.sleepTime !== 'string' ||
    !isValidClockTime(value.wakeTime) ||
    !isValidClockTime(value.sleepTime) ||
    value.wakeTime === value.sleepTime
  ) {
    return false;
  }

  if (!Array.isArray(value.recurringBlocks)) return false;
  if (!value.recurringBlocks.every(isValidRecurringBlock)) return false;

  if (!isRecord(value.breakPreferences)) return false;
  const { everyMinutes, durationMinutes } = value.breakPreferences;
  if (
    typeof everyMinutes !== 'number' ||
    !Number.isInteger(everyMinutes) ||
    everyMinutes < 15 ||
    everyMinutes > 360
  ) {
    return false;
  }
  if (
    typeof durationMinutes !== 'number' ||
    !Number.isInteger(durationMinutes) ||
    durationMinutes < 0 ||
    durationMinutes > 120
  ) {
    return false;
  }

  if (
    typeof value.transitionBufferMinutes !== 'number' ||
    !Number.isInteger(value.transitionBufferMinutes) ||
    value.transitionBufferMinutes < 0 ||
    value.transitionBufferMinutes > 120
  ) {
    return false;
  }

  return true;
}

function isValidFixedEventItem(value: unknown): value is FixedEventItem {
  if (!isRecord(value)) return false;
  if (value.kind !== 'fixed_event') return false;
  if (typeof value.id !== 'string' || value.id.trim() === '') return false;
  if (typeof value.title !== 'string' || value.title.trim() === '') return false;
  if (typeof value.date !== 'string' || !isValidIsoDate(value.date)) return false;
  if (typeof value.startTime !== 'string' || typeof value.endTime !== 'string') {
    return false;
  }
  const start = parseClockTimeMinutes(value.startTime);
  const end = parseClockTimeMinutes(value.endTime);
  if (start === null || end === null || end <= start) return false;
  if (typeof value.notes !== 'string') return false;
  if (!isValidManualSource(value.source)) return false;
  if (typeof value.createdAt !== 'string' || typeof value.updatedAt !== 'string') {
    return false;
  }
  return true;
}

function isValidFlexibleTaskItem(value: unknown): value is FlexibleTaskItem {
  if (!isRecord(value)) return false;
  if (value.kind !== 'flexible_task') return false;
  if (typeof value.id !== 'string' || value.id.trim() === '') return false;
  if (typeof value.title !== 'string' || value.title.trim() === '') return false;
  if (typeof value.date !== 'string' || !isValidIsoDate(value.date)) return false;
  if (
    typeof value.durationMinutes !== 'number' ||
    !Number.isInteger(value.durationMinutes) ||
    value.durationMinutes <= 0 ||
    value.durationMinutes > 1440
  ) {
    return false;
  }
  if (
    value.earliestStart !== null &&
    (typeof value.earliestStart !== 'string' || !isValidClockTime(value.earliestStart))
  ) {
    return false;
  }
  if (
    value.deadline !== null &&
    (typeof value.deadline !== 'string' || !isValidClockTime(value.deadline))
  ) {
    return false;
  }
  if (
    value.priority !== 'low' &&
    value.priority !== 'medium' &&
    value.priority !== 'high'
  ) {
    return false;
  }
  if (typeof value.allowSplit !== 'boolean') return false;
  if (typeof value.notes !== 'string') return false;
  if (!isValidManualSource(value.source)) return false;
  if (typeof value.createdAt !== 'string' || typeof value.updatedAt !== 'string') {
    return false;
  }
  return true;
}

function isValidPlannerItem(value: unknown): value is PlannerItem {
  if (!isRecord(value)) return false;
  if (value.kind === 'fixed_event') return isValidFixedEventItem(value);
  if (value.kind === 'flexible_task') return isValidFlexibleTaskItem(value);
  return false;
}

function isValidScheduledBlock(value: unknown): value is ScheduledBlock {
  if (!isRecord(value)) return false;
  if (typeof value.id !== 'string' || value.id.trim() === '') return false;
  if (
    value.kind !== 'fixed_event' &&
    value.kind !== 'routine' &&
    value.kind !== 'task' &&
    value.kind !== 'break'
  ) {
    return false;
  }
  if (typeof value.title !== 'string' || value.title.trim() === '') return false;
  if (typeof value.startDate !== 'string' || !isValidIsoDate(value.startDate)) {
    return false;
  }
  if (typeof value.startTime !== 'string' || !isValidClockTime(value.startTime)) {
    return false;
  }
  if (typeof value.endDate !== 'string' || !isValidIsoDate(value.endDate)) {
    return false;
  }
  if (typeof value.endTime !== 'string' || !isValidClockTime(value.endTime)) {
    return false;
  }
  if (value.sourceItemId !== null && typeof value.sourceItemId !== 'string') {
    return false;
  }
  if (
    value.sourceRoutineId !== null &&
    typeof value.sourceRoutineId !== 'string'
  ) {
    return false;
  }
  if (
    value.status !== 'planned' &&
    value.status !== 'completed' &&
    value.status !== 'skipped' &&
    value.status !== 'rescheduled'
  ) {
    return false;
  }
  return true;
}

function isValidScheduleConflict(value: unknown): value is ScheduleConflict {
  if (!isRecord(value)) return false;
  if (typeof value.id !== 'string' || value.id.trim() === '') return false;
  if (
    value.kind !== 'event_routine_overlap' &&
    value.kind !== 'event_event_overlap' &&
    value.kind !== 'routine_routine_overlap' &&
    value.kind !== 'outside_awake_window'
  ) {
    return false;
  }
  if (typeof value.message !== 'string') return false;
  if (!Array.isArray(value.blockIds) || !Array.isArray(value.sourceItemIds)) {
    return false;
  }
  if (typeof value.startDate !== 'string' || !isValidIsoDate(value.startDate)) {
    return false;
  }
  if (typeof value.startTime !== 'string' || !isValidClockTime(value.startTime)) {
    return false;
  }
  if (typeof value.endDate !== 'string' || !isValidIsoDate(value.endDate)) {
    return false;
  }
  if (typeof value.endTime !== 'string' || !isValidClockTime(value.endTime)) {
    return false;
  }
  return true;
}

function isValidUnscheduledTask(value: unknown): value is UnscheduledTask {
  if (!isRecord(value)) return false;
  if (typeof value.taskId !== 'string' || value.taskId.trim() === '') return false;
  if (typeof value.title !== 'string') return false;
  if (
    typeof value.durationMinutes !== 'number' ||
    !Number.isInteger(value.durationMinutes) ||
    value.durationMinutes <= 0
  ) {
    return false;
  }
  if (
    value.priority !== 'low' &&
    value.priority !== 'medium' &&
    value.priority !== 'high'
  ) {
    return false;
  }
  if (typeof value.allowSplit !== 'boolean') return false;
  if (
    value.earliestStart !== null &&
    (typeof value.earliestStart !== 'string' || !isValidClockTime(value.earliestStart))
  ) {
    return false;
  }
  if (
    value.deadline !== null &&
    (typeof value.deadline !== 'string' || !isValidClockTime(value.deadline))
  ) {
    return false;
  }
  if (
    value.reasonCode !== 'no_continuous_gap' &&
    value.reasonCode !== 'insufficient_total_time' &&
    value.reasonCode !== 'missed_deadline' &&
    value.reasonCode !== 'outside_awake_window'
  ) {
    return false;
  }
  if (typeof value.reason !== 'string') return false;
  return true;
}

function isValidRecoveryContext(value: unknown): value is DelayRecoveryContext {
  if (!isRecord(value)) return false;
  if (
    typeof value.delayMinutes !== 'number' ||
    !Number.isInteger(value.delayMinutes) ||
    value.delayMinutes <= 0
  ) {
    return false;
  }
  if (
    typeof value.asOfDate !== 'string' ||
    !isValidIsoDate(value.asOfDate) ||
    typeof value.asOfTime !== 'string' ||
    !isValidClockTime(value.asOfTime) ||
    typeof value.cutoffDate !== 'string' ||
    !isValidIsoDate(value.cutoffDate) ||
    typeof value.cutoffTime !== 'string' ||
    !isValidClockTime(value.cutoffTime)
  ) {
    return false;
  }
  if (
    value.resumeDate !== null &&
    (typeof value.resumeDate !== 'string' || !isValidIsoDate(value.resumeDate))
  ) {
    return false;
  }
  if (
    value.resumeTime !== null &&
    (typeof value.resumeTime !== 'string' || !isValidClockTime(value.resumeTime))
  ) {
    return false;
  }
  return true;
}

function isValidDayPlanShape(value: unknown): value is DayPlan {
  if (!isRecord(value)) return false;
  if (typeof value.id !== 'string' || value.id.trim() === '') return false;
  if (typeof value.date !== 'string' || !isValidIsoDate(value.date)) return false;
  if (typeof value.revision !== 'number' || !Number.isInteger(value.revision)) {
    return false;
  }
  if (typeof value.generatedAt !== 'string') return false;
  if (typeof value.inputSignature !== 'string') return false;

  if (!isRecord(value.awakeWindow)) return false;
  const aw = value.awakeWindow;
  if (
    typeof aw.startDate !== 'string' ||
    !isValidIsoDate(aw.startDate) ||
    typeof aw.startTime !== 'string' ||
    !isValidClockTime(aw.startTime) ||
    typeof aw.endDate !== 'string' ||
    !isValidIsoDate(aw.endDate) ||
    typeof aw.endTime !== 'string' ||
    !isValidClockTime(aw.endTime) ||
    typeof aw.isOvernight !== 'boolean'
  ) {
    return false;
  }

  if (!Array.isArray(value.blocks) || !value.blocks.every(isValidScheduledBlock)) {
    return false;
  }
  if (
    value.rescheduledBlocks !== undefined &&
    (!Array.isArray(value.rescheduledBlocks) ||
      !value.rescheduledBlocks.every(isValidScheduledBlock))
  ) {
    return false;
  }
  if (
    !Array.isArray(value.conflicts) ||
    !value.conflicts.every(isValidScheduleConflict)
  ) {
    return false;
  }
  if (
    !Array.isArray(value.unscheduled) ||
    !value.unscheduled.every(isValidUnscheduledTask)
  ) {
    return false;
  }
  if (
    value.recoveryContext !== undefined &&
    !isValidRecoveryContext(value.recoveryContext)
  ) {
    return false;
  }

  return true;
}

function isValidPlansByDate(value: unknown): value is Record<string, DayPlan[]> {
  if (!isRecord(value)) return false;
  for (const [dateKey, revisions] of Object.entries(value)) {
    if (!isValidIsoDate(dateKey)) return false;
    if (!Array.isArray(revisions)) return false;
    if (
      !revisions.every(
        (plan) => isValidDayPlanShape(plan) && plan.date === dateKey
      )
    ) {
      return false;
    }
  }
  return true;
}

function normalizePlansByDate(
  plansByDate: Record<string, DayPlan[]>
): Record<string, DayPlan[]> {
  const normalized: Record<string, DayPlan[]> = {};
  for (const [dateKey, revisions] of Object.entries(plansByDate)) {
    normalized[dateKey] = revisions.map((plan) => ({
      ...plan,
      rescheduledBlocks: Array.isArray(plan.rescheduledBlocks)
        ? plan.rescheduledBlocks
        : [],
    }));
  }
  return normalized;
}

function hasUniqueItemIds(items: PlannerItem[]): boolean {
  return new Set(items.map((item) => item.id)).size === items.length;
}

export function isValidPlannerDocumentV1(value: unknown): value is PlannerDocumentV1 {
  if (!isRecord(value)) return false;
  if (value.version !== 1) return false;
  if (typeof value.timeZone !== 'string' || value.timeZone.trim() === '') {
    return false;
  }
  if (!isValidPreferences(value.preferences)) return false;
  if (!Array.isArray(value.items)) return false;
  return value.items.every(isValidPlannerItem) && hasUniqueItemIds(value.items);
}

export function isValidPlannerDocument(value: unknown): value is PlannerDocument {
  if (!isRecord(value)) return false;
  if (value.version !== 2) return false;
  if (typeof value.timeZone !== 'string' || value.timeZone.trim() === '') {
    return false;
  }
  if (!isValidPreferences(value.preferences)) return false;
  if (!Array.isArray(value.items)) return false;
  if (!value.items.every(isValidPlannerItem) || !hasUniqueItemIds(value.items)) {
    return false;
  }
  if (!isValidPlansByDate(value.plansByDate)) return false;
  return true;
}

export function migrateV1ToV2(v1: PlannerDocumentV1): PlannerDocument {
  return {
    version: 2,
    timeZone: v1.timeZone || getBrowserTimeZone(),
    preferences: v1.preferences,
    items: v1.items,
    plansByDate: {},
  };
}

export function normalizeV2Document(doc: PlannerDocument): PlannerDocument {
  return {
    ...doc,
    plansByDate: normalizePlansByDate(doc.plansByDate),
  };
}

function resolveDefaultStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Loads the v2 PlannerDocument, migrating from `dayweave.planner.v1` or normalizing
 * earlier v2 DayPlan records without overwriting unreadable data.
 */
export function loadPlannerDocument(
  storage: StorageLike | null = resolveDefaultStorage()
): StorageLoadResult {
  const timeZone = getBrowserTimeZone();

  if (!storage) {
    return {
      status: 'unavailable',
      document: createDefaultPlannerDocument(timeZone),
      rawStoredValue: null,
      error: 'Browser local storage is unavailable in this environment.',
    };
  }

  let rawV2: string | null;
  try {
    rawV2 = storage.getItem(PLANNER_STORAGE_KEY);
  } catch (err) {
    return {
      status: 'unavailable',
      document: createDefaultPlannerDocument(timeZone),
      rawStoredValue: null,
      error:
        err instanceof Error
          ? err.message
          : 'Unable to read from browser local storage.',
    };
  }

  if (rawV2 !== null) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawV2);
    } catch {
      return {
        status: 'corrupted',
        document: createDefaultPlannerDocument(timeZone),
        rawCorruptedValue: rawV2,
        rawStoredValue: rawV2,
        error:
          'Saved planner data could not be parsed as JSON. The original raw record was left preserved in local storage.',
      };
    }

    if (isValidPlannerDocument(parsed)) {
      return {
        status: 'loaded',
        document: normalizeV2Document(parsed),
        rawStoredValue: rawV2,
      };
    }

    if (isValidPlannerDocumentV1(parsed)) {
      return {
        status: 'loaded',
        document: migrateV1ToV2(parsed),
        rawStoredValue: rawV2,
        migratedFromV1: true,
      };
    }

    return {
      status: 'corrupted',
      document: createDefaultPlannerDocument(timeZone),
      rawCorruptedValue: rawV2,
      rawStoredValue: rawV2,
      error:
        'Saved planner data does not match the version 2 schema. The original raw record was left preserved in local storage.',
    };
  }

  // Check for existing v1 data to migrate cleanly
  let rawV1: string | null;
  try {
    rawV1 = storage.getItem(PLANNER_V1_STORAGE_KEY);
  } catch (err) {
    return {
      status: 'unavailable',
      document: createDefaultPlannerDocument(timeZone),
      rawStoredValue: null,
      error:
        err instanceof Error
          ? err.message
          : 'Unable to read from browser local storage.',
    };
  }

  if (rawV1 === null) {
    return {
      status: 'empty',
      document: createDefaultPlannerDocument(timeZone),
      rawStoredValue: null,
    };
  }

  let parsedV1: unknown;
  try {
    parsedV1 = JSON.parse(rawV1);
  } catch {
    return {
      status: 'corrupted',
      document: createDefaultPlannerDocument(timeZone),
      rawCorruptedValue: rawV1,
      rawStoredValue: null,
      error:
        'Saved version 1 planner data could not be parsed as JSON. The original raw record was left preserved in local storage.',
    };
  }

  if (!isValidPlannerDocumentV1(parsedV1)) {
    return {
      status: 'corrupted',
      document: createDefaultPlannerDocument(timeZone),
      rawCorruptedValue: rawV1,
      rawStoredValue: null,
      error:
        'Saved version 1 planner data does not match the expected schema. The original raw record was left preserved in local storage.',
    };
  }

  const migrated = migrateV1ToV2(parsedV1);
  return {
    status: 'loaded',
    document: migrated,
    rawStoredValue: null,
    migratedFromV1: true,
  };
}

export interface SavePlannerOptions {
  preserveCorruptedRaw?: string | null;
  backupKeySuffix?: string;
  /**
   * When defined (including `null` for an empty v2 slot), verifies the stored
   * record still equals `expectedRaw` before writing.
   */
  expectedRaw?: string | null;
}

function resolveDefaultLockManager(): LockManagerLike | null {
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.locks &&
      typeof navigator.locks.request === 'function'
    ) {
      return navigator.locks;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Checks whether a browser `storage` event represents a change to DayWeave's
 * v2 planner record relative to the tab's last known raw string.
 */
export function didAnotherTabModifyPlannerStorage(
  event: {
    key: string | null;
    newValue: string | null;
    storageArea?: unknown;
  },
  expectedRaw: string | null,
  localStorageRef?: unknown
): boolean {
  if (
    localStorageRef !== undefined &&
    event.storageArea !== undefined &&
    event.storageArea !== null &&
    event.storageArea !== localStorageRef
  ) {
    return false;
  }
  if (event.key !== null && event.key !== PLANNER_STORAGE_KEY) {
    return false;
  }
  return event.newValue !== expectedRaw;
}

/**
 * Persists a version 2 PlannerDocument to localStorage (`dayweave.planner.v2`).
 */
export function savePlannerDocument(
  document: PlannerDocument,
  storage: StorageLike | null = resolveDefaultStorage(),
  options: SavePlannerOptions = {}
): StorageSaveResult {
  if (!storage) {
    return {
      ok: false,
      error: 'Browser local storage is unavailable, so changes could not be saved.',
    };
  }

  let backedUpCorruptedKey: string | undefined;

  try {
    if (options.expectedRaw !== undefined) {
      const currentRaw = storage.getItem(PLANNER_STORAGE_KEY);
      if (currentRaw !== options.expectedRaw) {
        return {
          ok: false,
          stale: true,
          error: STALE_SAVE_ERROR_MESSAGE,
        };
      }
    }

    if (options.preserveCorruptedRaw) {
      const suffix = options.backupKeySuffix ?? String(Date.now());
      backedUpCorruptedKey = `${PLANNER_UNREADABLE_BACKUP_PREFIX}.${suffix}`;
      storage.setItem(backedUpCorruptedKey, options.preserveCorruptedRaw);
    }

    const payload: PlannerDocument = {
      ...document,
      version: 2,
      timeZone: document.timeZone || getBrowserTimeZone(),
      plansByDate: normalizePlansByDate(document.plansByDate ?? {}),
    };

    const serializedPayload = JSON.stringify(payload);
    storage.setItem(PLANNER_STORAGE_KEY, serializedPayload);
    return { ok: true, backedUpCorruptedKey, savedRaw: serializedPayload };
  } catch (err) {
    const reason =
      err instanceof Error ? err.message : 'Unknown local storage write error.';
    return {
      ok: false,
      error: `Failed to save planner data to local storage: ${reason}`,
    };
  }
}

/**
 * Serializes the stale-check and write across browser tabs using the Web Locks API
 * (`navigator.locks`) when supported. Falls back to unserialized check-then-write
 * when `navigator.locks` is unavailable (sequential stale saves are still rejected,
 * but truly simultaneous cross-tab writes cannot be mutually excluded without locks).
 */
export async function savePlannerDocumentGuarded(
  document: PlannerDocument,
  options: SavePlannerOptions = {},
  storage: StorageLike | null = resolveDefaultStorage(),
  lockManager: LockManagerLike | null = resolveDefaultLockManager()
): Promise<StorageSaveResult> {
  const runSave = () => savePlannerDocument(document, storage, options);

  if (!lockManager) {
    return runSave();
  }

  let callbackEntered = false;
  try {
    return await lockManager.request(PLANNER_WRITE_LOCK_NAME, () => {
      callbackEntered = true;
      return runSave();
    });
  } catch (err) {
    if (!callbackEntered) {
      return runSave();
    }
    const reason =
      err instanceof Error ? err.message : 'Unknown cross-tab lock error.';
    return {
      ok: false,
      error: `Failed to save planner data to local storage: ${reason}`,
    };
  }
}
