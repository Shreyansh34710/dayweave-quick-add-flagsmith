import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addDays,
  formatIsoLocalDate,
  parseIsoLocalDate,
} from '../features/today/dateUtils.ts';
import { parseInboxMessage } from '../features/inbox/parseInboxMessage.ts';
import {
  DAYWEAVE_BACKUP_APP,
  DAYWEAVE_BACKUP_FORMAT_VERSION,
  DAYWEAVE_BACKUP_KIND,
  buildBackupFilename,
  parseAndValidateBackup,
  serializeBackup,
} from './backup.ts';
import {
  createDefaultPlannerDocument,
  createDefaultPreferences,
} from './defaults.ts';
import {
  applyDelayRecoveryPreview,
  computePlanFingerprint,
  computePlanInputSignature,
  computeTaskProgressSummary,
  generateDayPlan,
  previewDelayRecovery,
  resolveDefaultDelayBaselineOffset,
} from './scheduler.ts';
import {
  PLANNER_STORAGE_KEY,
  PLANNER_UNREADABLE_BACKUP_PREFIX,
  PLANNER_V1_STORAGE_KEY,
  didAnotherTabModifyPlannerStorage,
  loadPlannerDocument,
  savePlannerDocument,
  savePlannerDocumentGuarded,
  type LockManagerLike,
  type StorageLike,
} from './storage.ts';
import type {
  FixedEventItem,
  FlexibleTaskItem,
  PlannerDocumentV1,
  PlannerPreferences,
} from './types.ts';
import {
  describeSleepWindow,
  validateFixedEventInput,
  validateFlexibleTaskInput,
  validatePreferencesInput,
} from './validation.ts';

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike & {
  store: Map<string, string>;
} {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    store,
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

function makeEvent(
  overrides: Partial<FixedEventItem> & Pick<FixedEventItem, 'id' | 'title' | 'date' | 'startTime' | 'endTime'>
): FixedEventItem {
  return {
    kind: 'fixed_event',
    notes: '',
    source: { app: 'manual', externalId: null },
    createdAt: '2026-11-27T10:00:00.000Z',
    updatedAt: '2026-11-27T10:00:00.000Z',
    ...overrides,
  };
}

function makeTask(
  overrides: Partial<FlexibleTaskItem> & Pick<FlexibleTaskItem, 'id' | 'title' | 'date' | 'durationMinutes'>
): FlexibleTaskItem {
  return {
    kind: 'flexible_task',
    earliestStart: null,
    deadline: null,
    priority: 'medium',
    allowSplit: false,
    notes: '',
    source: { app: 'manual', externalId: null },
    createdAt: '2026-11-27T10:00:00.000Z',
    updatedAt: '2026-11-27T10:00:00.000Z',
    ...overrides,
  };
}

function makeBasePreferences(
  patch: Partial<PlannerPreferences> = {}
): PlannerPreferences {
  return {
    ...createDefaultPreferences(),
    recurringBlocks: [],
    breakPreferences: { everyMinutes: 90, durationMinutes: 10 },
    transitionBufferMinutes: 10,
    ...patch,
  };
}

test('local date parsing and formatting stay on the exact YYYY-MM-DD calendar day', () => {
  const parsed = parseIsoLocalDate('2026-11-27');
  assert.ok(parsed !== null);
  if (!parsed) throw new Error('Expected parsed date');
  assert.equal(formatIsoLocalDate(parsed), '2026-11-27');
  assert.equal(formatIsoLocalDate(addDays(parsed, 1)), '2026-11-28');
  assert.equal(formatIsoLocalDate(addDays(parsed, -1)), '2026-11-26');
  assert.equal(parseIsoLocalDate('2026-02-30'), null);
  assert.equal(parseIsoLocalDate('invalid-date'), null);
});

test('fixed event validation enforces title, valid date, and start < end', () => {
  const invalid = validateFixedEventInput({
    title: '   ',
    date: '2026-11-27',
    startTime: '14:00',
    endTime: '13:30',
    notes: '',
  });
  assert.equal(invalid.ok, false);
  if (!invalid.ok) {
    assert.ok(invalid.errors.title);
    assert.ok(invalid.errors.endTime);
  }

  const valid = validateFixedEventInput({
    title: 'Design sync',
    date: '2026-11-27',
    startTime: '10:00',
    endTime: '11:00',
    notes: 'Room B',
  });
  assert.equal(valid.ok, true);
});

test('flexible task validation checks positive duration and same-day time constraints', () => {
  const badDuration = validateFlexibleTaskInput({
    title: 'Read paper',
    date: '2026-11-27',
    durationMinutes: '0',
    earliestStart: '',
    deadline: '',
    priority: 'medium',
    allowSplit: false,
    notes: '',
  });
  assert.equal(badDuration.ok, false);

  const badWindow = validateFlexibleTaskInput({
    title: 'Deep work',
    date: '2026-11-27',
    durationMinutes: '90',
    earliestStart: '13:00',
    deadline: '14:00',
    priority: 'high',
    allowSplit: false,
    notes: '',
  });
  assert.equal(badWindow.ok, false);
  if (!badWindow.ok) {
    assert.ok(badWindow.errors.deadline);
  }

  const valid = validateFlexibleTaskInput({
    title: 'Deep work',
    date: '2026-11-27',
    durationMinutes: '60',
    earliestStart: '13:00',
    deadline: '14:00',
    priority: 'medium',
    allowSplit: false,
    notes: '',
  });
  assert.equal(valid.ok, true);
});

test('sleep window accepts overnight awake windows and labels next-day bedtime', () => {
  const overnight = describeSleepWindow('09:30', '01:15');
  assert.equal(overnight.valid, true);
  assert.equal(overnight.isOvernight, true);
  assert.equal(overnight.awakeMinutes, 15 * 60 + 45);
  assert.match(overnight.label, /next day/i);

  const identical = describeSleepWindow('07:00', '07:00');
  assert.equal(identical.valid, false);
});

test('preferences validation rejects invalid block ordering and negative buffers', () => {
  const result = validatePreferencesInput({
    wakeTime: '08:00',
    sleepTime: '01:00',
    recurringBlocks: [
      {
        id: 'r1',
        title: 'Lunch',
        startTime: '13:00',
        endTime: '12:00',
        enabled: true,
      },
    ],
    breakEveryMinutes: '10',
    breakDurationMinutes: '-5',
    transitionBufferMinutes: '5',
  });
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.errors.breakEveryMinutes);
    assert.ok(result.errors.breakDurationMinutes);
    assert.ok(result.errors.recurringBlocks['r1']?.endTime);
  }
});

test('migrates v1 data from dayweave.planner.v1 to v2 and preserves unreadable data protection', () => {
  const v1Doc: PlannerDocumentV1 = {
    version: 1,
    timeZone: 'Asia/Kolkata',
    preferences: makeBasePreferences({ wakeTime: '09:00', sleepTime: '01:30' }),
    items: [
      makeEvent({
        id: 'evt_v1',
        title: 'Dentist',
        date: '2026-11-27',
        startTime: '10:00',
        endTime: '11:00',
      }),
    ],
  };

  const migrationStorage = createMemoryStorage({
    [PLANNER_V1_STORAGE_KEY]: JSON.stringify(v1Doc),
  });

  const migrated = loadPlannerDocument(migrationStorage);
  assert.equal(migrated.status, 'loaded');
  if (migrated.status === 'loaded') {
    assert.equal(migrated.migratedFromV1, true);
    assert.equal(migrated.document.version, 2);
    assert.equal(migrated.document.items.length, 1);
    assert.equal(migrated.document.items[0].id, 'evt_v1');
    assert.equal(migrated.document.preferences.wakeTime, '09:00');
    assert.deepEqual(migrated.document.plansByDate, {});
  }

  // Unreadable v2 payload is preserved on load and backed up on save
  const corruptedStorage = createMemoryStorage({
    [PLANNER_STORAGE_KEY]: '{not-valid-json',
  });
  const corruptedLoad = loadPlannerDocument(corruptedStorage);
  assert.equal(corruptedLoad.status, 'corrupted');
  assert.equal(corruptedStorage.getItem(PLANNER_STORAGE_KEY), '{not-valid-json');

  if (corruptedLoad.status === 'corrupted') {
    const recoverySave = savePlannerDocument(
      createDefaultPlannerDocument('UTC'),
      corruptedStorage,
      {
        preserveCorruptedRaw: corruptedLoad.rawCorruptedValue,
        backupKeySuffix: 'test',
      }
    );
    assert.equal(recoverySave.ok, true);
    assert.equal(
      corruptedStorage.getItem(`${PLANNER_UNREADABLE_BACKUP_PREFIX}.test`),
      '{not-valid-json'
    );
  }

  // Save failure is reported cleanly
  const failingStorage: StorageLike = {
    getItem: () => null,
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  };
  const failedSave = savePlannerDocument(
    createDefaultPlannerDocument('UTC'),
    failingStorage
  );
  assert.equal(failedSave.ok, false);
  if (!failedSave.ok) {
    assert.match(failedSave.error, /QuotaExceededError/);
  }
});

test('scheduler reports overlaps and out-of-window commitments while subtracting union once', () => {
  const preferences = makeBasePreferences({
    wakeTime: '08:00',
    sleepTime: '12:00',
    transitionBufferMinutes: 0,
    breakPreferences: { everyMinutes: 90, durationMinutes: 0 },
    recurringBlocks: [
      {
        id: 'r_morning',
        title: 'Morning routine',
        startTime: '08:00',
        endTime: '09:00',
        enabled: true,
      },
      {
        id: 'r_disabled',
        title: 'Disabled routine',
        startTime: '09:00',
        endTime: '10:00',
        enabled: false,
      },
    ],
  });

  // Event overlaps the routine from 08:30 to 09:00; union occupied is [08:00, 09:30] -> 150 min free [09:30, 12:00]
  // Also an early event [07:00, 07:30] outside awake window
  const items = [
    makeEvent({
      id: 'evt_overlap',
      title: 'Standup',
      date: '2026-11-27',
      startTime: '08:30',
      endTime: '09:30',
    }),
    makeEvent({
      id: 'evt_early',
      title: 'Early call',
      date: '2026-11-27',
      startTime: '07:00',
      endTime: '07:30',
    }),
    makeTask({
      id: 'tsk_fit',
      title: 'Full gap work',
      date: '2026-11-27',
      durationMinutes: 150,
    }),
  ];

  const plan = generateDayPlan({
    dateIso: '2026-11-27',
    items,
    preferences,
    revision: 1,
  });

  assert.equal(plan.conflicts.length, 2);
  assert.ok(
    plan.conflicts.some((c) => c.kind === 'outside_awake_window' && c.sourceItemIds.includes('evt_early'))
  );
  assert.ok(
    plan.conflicts.some((c) => c.kind === 'event_routine_overlap' && c.sourceItemIds.includes('evt_overlap'))
  );
  assert.equal(plan.unscheduled.length, 0);

  const taskBlock = plan.blocks.find((b) => b.sourceItemId === 'tsk_fit');
  assert.ok(taskBlock);
  assert.equal(taskBlock?.startTime, '09:30');
  assert.equal(taskBlock?.endTime, '12:00');
  assert.equal(taskBlock?.status, 'planned');
});

test('scheduler orders tasks by deadline, priority, and stable ID', () => {
  const preferences = makeBasePreferences({
    wakeTime: '09:00',
    sleepTime: '15:00',
    transitionBufferMinutes: 0,
    breakPreferences: { everyMinutes: 300, durationMinutes: 0 },
  });

  const items = [
    makeTask({
      id: 'tsk_no_deadline_high',
      title: 'No deadline high',
      date: '2026-11-27',
      durationMinutes: 60,
      priority: 'high',
      deadline: null,
    }),
    makeTask({
      id: 'tsk_b',
      title: 'Tie B',
      date: '2026-11-27',
      durationMinutes: 60,
      priority: 'medium',
      deadline: '13:00',
    }),
    makeTask({
      id: 'tsk_a',
      title: 'Tie A',
      date: '2026-11-27',
      durationMinutes: 60,
      priority: 'medium',
      deadline: '13:00',
    }),
    makeTask({
      id: 'tsk_high_1300',
      title: 'High 13:00',
      date: '2026-11-27',
      durationMinutes: 60,
      priority: 'high',
      deadline: '13:00',
    }),
    makeTask({
      id: 'tsk_earliest_deadline',
      title: 'Deadline 11:00',
      date: '2026-11-27',
      durationMinutes: 60,
      priority: 'low',
      deadline: '11:00',
    }),
  ];

  const plan = generateDayPlan({
    dateIso: '2026-11-27',
    items,
    preferences,
    revision: 1,
  });

  const taskIdsInOrder = plan.blocks
    .filter((b) => b.kind === 'task')
    .map((b) => b.sourceItemId);

  assert.deepEqual(taskIdsInOrder, [
    'tsk_earliest_deadline',
    'tsk_high_1300',
    'tsk_a',
    'tsk_b',
    'tsk_no_deadline_high',
  ]);
});

test('non-splittable tasks reject fragmented gaps and splittable tasks are all-or-nothing', () => {
  const preferences = makeBasePreferences({
    wakeTime: '09:00',
    sleepTime: '12:00',
    transitionBufferMinutes: 0,
    breakPreferences: { everyMinutes: 180, durationMinutes: 0 },
  });

  // 10:00 - 11:00 fixed event splits [09:00, 12:00] into two 60-min gaps
  const items = [
    makeEvent({
      id: 'evt_mid',
      title: 'Mid meeting',
      date: '2026-11-27',
      startTime: '10:00',
      endTime: '11:00',
    }),
    makeTask({
      id: 'tsk_no_split',
      title: 'Need continuous 90m',
      date: '2026-11-27',
      durationMinutes: 90,
      allowSplit: false,
      priority: 'high',
    }),
    makeTask({
      id: 'tsk_split_too_big',
      title: 'Needs 150m even split',
      date: '2026-11-27',
      durationMinutes: 150,
      allowSplit: true,
      priority: 'medium',
    }),
    makeTask({
      id: 'tsk_split_fits',
      title: 'Fits across two 60m gaps',
      date: '2026-11-27',
      durationMinutes: 120,
      allowSplit: true,
      priority: 'low',
    }),
  ];

  const plan = generateDayPlan({
    dateIso: '2026-11-27',
    items,
    preferences,
    revision: 1,
  });

  assert.equal(plan.unscheduled.length, 2);
  const noSplitFailure = plan.unscheduled.find((u) => u.taskId === 'tsk_no_split');
  const tooBigFailure = plan.unscheduled.find(
    (u) => u.taskId === 'tsk_split_too_big'
  );
  assert.equal(noSplitFailure?.reasonCode, 'no_continuous_gap');
  assert.equal(tooBigFailure?.reasonCode, 'insufficient_total_time');

  // Ensure tsk_split_too_big left zero partial blocks behind and tsk_split_fits claimed both 60-min gaps
  const tooBigBlocks = plan.blocks.filter(
    (b) => b.sourceItemId === 'tsk_split_too_big'
  );
  assert.equal(tooBigBlocks.length, 0);

  const fitBlocks = plan.blocks.filter((b) => b.sourceItemId === 'tsk_split_fits');
  assert.equal(fitBlocks.length, 2);
  assert.equal(fitBlocks[0].startTime, '09:00');
  assert.equal(fitBlocks[0].endTime, '10:00');
  assert.equal(fitBlocks[0].partIndex, 1);
  assert.equal(fitBlocks[0].partCount, 2);
  assert.equal(fitBlocks[1].startTime, '11:00');
  assert.equal(fitBlocks[1].endTime, '12:00');
  assert.equal(fitBlocks[1].partIndex, 2);
  assert.equal(fitBlocks[1].partCount, 2);
});

test('breaks and transition buffers interact without double-reserving or splitting intact tasks', () => {
  const preferences = makeBasePreferences({
    wakeTime: '09:00',
    sleepTime: '13:00',
    transitionBufferMinutes: 10,
    breakPreferences: { everyMinutes: 60, durationMinutes: 15 },
  });

  const items = [
    makeEvent({
      id: 'evt_morning',
      title: 'Briefing',
      date: '2026-11-27',
      startTime: '09:00',
      endTime: '09:30',
    }),
    // Non-splittable 75m task stays intact, starts after 10m buffer (09:40 -> 10:55), triggers 15m break (10:55 -> 11:10)
    makeTask({
      id: 'tsk_intact',
      title: 'Intact deep work',
      date: '2026-11-27',
      durationMinutes: 75,
      allowSplit: false,
      priority: 'high',
    }),
    // Next task starts right after the 15m break at 11:10 (no extra 10m stacked on top of 15m break!)
    makeTask({
      id: 'tsk_after_break',
      title: 'Follow-up task',
      date: '2026-11-27',
      durationMinutes: 30,
      allowSplit: false,
      priority: 'medium',
    }),
  ];

  const plan = generateDayPlan({
    dateIso: '2026-11-27',
    items,
    preferences,
    revision: 1,
  });

  const intactBlocks = plan.blocks.filter((b) => b.sourceItemId === 'tsk_intact');
  assert.equal(intactBlocks.length, 1);
  assert.equal(intactBlocks[0].startTime, '09:40');
  assert.equal(intactBlocks[0].endTime, '10:55');

  const breakBlock = plan.blocks.find((b) => b.kind === 'break');
  assert.ok(breakBlock);
  assert.equal(breakBlock?.startTime, '10:55');
  assert.equal(breakBlock?.endTime, '11:10');

  const nextTask = plan.blocks.find((b) => b.sourceItemId === 'tsk_after_break');
  assert.ok(nextTask);
  assert.equal(nextTask?.startTime, '11:10');
  assert.equal(nextTask?.endTime, '11:40');
});

test('overnight awake window includes next-date fixed events and routines and records post-midnight dates', () => {
  const preferences = makeBasePreferences({
    wakeTime: '22:00',
    sleepTime: '04:00',
    transitionBufferMinutes: 10,
    breakPreferences: { everyMinutes: 180, durationMinutes: 0 },
    recurringBlocks: [
      {
        id: 'r_midnight',
        title: 'Midnight stretch',
        startTime: '00:30',
        endTime: '01:00',
        enabled: true,
      },
      {
        id: 'r_daytime',
        title: 'Afternoon routine',
        startTime: '14:00',
        endTime: '14:30',
        enabled: true,
      },
    ],
  });

  const items = [
    makeEvent({
      id: 'evt_night_kickoff',
      title: 'Night shift start',
      date: '2026-11-27',
      startTime: '22:15',
      endTime: '23:15',
    }),
    // Next-date fixed event intersecting awake window [22:00 Nov 27, 04:00 Nov 28]
    makeEvent({
      id: 'evt_next_day_deploy',
      title: 'Early AM deploy',
      date: '2026-11-28',
      startTime: '01:30',
      endTime: '02:30',
    }),
    // Next-date fixed event outside awake window (should NOT be included)
    makeEvent({
      id: 'evt_next_day_later',
      title: 'Morning standup',
      date: '2026-11-28',
      startTime: '09:00',
      endTime: '09:30',
    }),
    makeTask({
      id: 'tsk_overnight',
      title: 'Overnight task',
      date: '2026-11-27',
      durationMinutes: 60,
      earliestStart: '23:00',
      deadline: null,
    }),
  ];

  const plan = generateDayPlan({
    dateIso: '2026-11-27',
    items,
    preferences,
    revision: 1,
  });

  assert.equal(plan.awakeWindow.isOvernight, true);
  assert.equal(plan.awakeWindow.startDate, '2026-11-27');
  assert.equal(plan.awakeWindow.endDate, '2026-11-28');

  // Next-date intersecting event & routine included; 09:00 next-day event excluded
  assert.ok(plan.blocks.some((b) => b.sourceItemId === 'evt_next_day_deploy'));
  assert.ok(!plan.blocks.some((b) => b.sourceItemId === 'evt_next_day_later'));

  const midnightRoutine = plan.blocks.find(
    (b) => b.sourceRoutineId === 'r_midnight'
  );
  assert.ok(midnightRoutine);
  assert.equal(midnightRoutine?.startDate, '2026-11-28');
  assert.equal(midnightRoutine?.endDate, '2026-11-28');

  // Task with earliestStart 23:00 on Nov 27 should land cleanly after Midnight stretch or Deploy on Nov 28
  const taskBlock = plan.blocks.find((b) => b.sourceItemId === 'tsk_overnight');
  assert.ok(taskBlock);
  assert.equal(taskBlock?.startDate, '2026-11-28');
  assert.equal(taskBlock?.startTime, '02:40');
  assert.equal(taskBlock?.endTime, '03:40');
});

test('saves and reloads dated DayPlan revisions, retains history, and detects stale inputs', () => {
  const storage = createMemoryStorage();
  const doc = createDefaultPlannerDocument('Asia/Kolkata');
  doc.preferences = makeBasePreferences();
  doc.items = [
    makeTask({
      id: 'tsk_1',
      title: 'Write docs',
      date: '2026-11-27',
      durationMinutes: 45,
    }),
  ];

  const rev1 = generateDayPlan({
    dateIso: '2026-11-27',
    items: doc.items,
    preferences: doc.preferences,
    revision: 1,
  });

  // Simulate adding another task so signature changes
  const updatedItems = [
    ...doc.items,
    makeTask({
      id: 'tsk_2',
      title: 'Review PR',
      date: '2026-11-27',
      durationMinutes: 30,
    }),
  ];

  const newSig = computePlanInputSignature(
    '2026-11-27',
    updatedItems,
    doc.preferences
  );
  assert.notEqual(rev1.inputSignature, newSig);

  const rev2 = generateDayPlan({
    dateIso: '2026-11-27',
    items: updatedItems,
    preferences: doc.preferences,
    revision: 2,
  });

  doc.items = updatedItems;
  doc.plansByDate['2026-11-27'] = [rev1, rev2];

  const saveRes = savePlannerDocument(doc, storage);
  assert.equal(saveRes.ok, true);

  const reloaded = loadPlannerDocument(storage);
  assert.equal(reloaded.status, 'loaded');
  assert.equal(reloaded.document.version, 2);
  assert.equal(reloaded.document.plansByDate['2026-11-27']?.length, 2);
  assert.equal(reloaded.document.plansByDate['2026-11-27']?.[0].revision, 1);
  assert.equal(reloaded.document.plansByDate['2026-11-27']?.[1].revision, 2);
});

test('block outcomes persist across reload and ordinary regeneration preserves completed and skipped work', () => {
  const storage = createMemoryStorage();
  const preferences = makeBasePreferences({
    wakeTime: '09:00',
    sleepTime: '15:00',
    transitionBufferMinutes: 0,
    breakPreferences: { everyMinutes: 180, durationMinutes: 0 },
  });

  const evt = makeEvent({
    id: 'evt_standup',
    title: 'Standup',
    date: '2026-11-27',
    startTime: '09:00',
    endTime: '09:30',
  });
  const tskDone = makeTask({
    id: 'tsk_done',
    title: 'Morning review',
    date: '2026-11-27',
    durationMinutes: 60,
    priority: 'high',
  });
  const tskSkip = makeTask({
    id: 'tsk_skip',
    title: 'Optional cleanup',
    date: '2026-11-27',
    durationMinutes: 30,
    priority: 'medium',
  });
  const tskNew = makeTask({
    id: 'tsk_new',
    title: 'Added afternoon work',
    date: '2026-11-27',
    durationMinutes: 45,
    priority: 'low',
  });

  const rev1 = generateDayPlan({
    dateIso: '2026-11-27',
    items: [evt, tskDone, tskSkip],
    preferences,
    revision: 1,
  });

  // Record outcomes on event, tskDone (completed), and tskSkip (skipped)
  rev1.blocks = rev1.blocks.map((block) => {
    if (block.sourceItemId === 'evt_standup') {
      return { ...block, status: 'completed' };
    }
    if (block.sourceItemId === 'tsk_done') {
      return { ...block, status: 'completed' };
    }
    if (block.sourceItemId === 'tsk_skip') {
      return { ...block, status: 'skipped' };
    }
    return block;
  });

  const doc = createDefaultPlannerDocument('UTC');
  doc.preferences = preferences;
  doc.items = [evt, tskDone, tskSkip, tskNew];
  doc.plansByDate['2026-11-27'] = [rev1];

  assert.equal(savePlannerDocument(doc, storage).ok, true);
  const reloaded = loadPlannerDocument(storage);
  assert.equal(reloaded.status, 'loaded');

  const reloadedPlan = reloaded.document.plansByDate['2026-11-27'][0];
  assert.equal(
    reloadedPlan.blocks.find((b) => b.sourceItemId === 'evt_standup')?.status,
    'completed'
  );
  assert.equal(
    reloadedPlan.blocks.find((b) => b.sourceItemId === 'tsk_skip')?.status,
    'skipped'
  );

  // Ordinary regeneration preserves recorded outcomes and does NOT re-schedule completed or skipped work
  const rev2 = generateDayPlan({
    dateIso: '2026-11-27',
    items: reloaded.document.items,
    preferences,
    revision: 2,
    existingPlan: reloadedPlan,
  });

  assert.equal(
    rev2.blocks.filter((b) => b.sourceItemId === 'tsk_done').length,
    1
  );
  assert.equal(
    rev2.blocks.find((b) => b.sourceItemId === 'tsk_done')?.status,
    'completed'
  );
  assert.equal(
    rev2.blocks.filter((b) => b.sourceItemId === 'tsk_skip').length,
    1
  );
  assert.equal(
    rev2.blocks.find((b) => b.sourceItemId === 'tsk_skip')?.status,
    'skipped'
  );
  // New task places in remaining open slot after tsk_skip (11:00 -> 11:45)
  const newBlock = rev2.blocks.find((b) => b.sourceItemId === 'tsk_new');
  assert.ok(newBlock);
  assert.equal(newBlock?.status, 'planned');
  assert.equal(newBlock?.startTime, '11:00');
});

test('split task partial completion and skipping keep recorded minutes out of later scheduling', () => {
  const preferences = makeBasePreferences({
    wakeTime: '09:00',
    sleepTime: '14:00',
    transitionBufferMinutes: 0,
    breakPreferences: { everyMinutes: 300, durationMinutes: 0 },
  });

  const splitTask = makeTask({
    id: 'tsk_split',
    title: 'Modular refactor',
    date: '2026-11-27',
    durationMinutes: 120,
    allowSplit: true,
  });
  const evtMid = makeEvent({
    id: 'evt_mid',
    title: 'Sync',
    date: '2026-11-27',
    startTime: '10:00',
    endTime: '11:00',
  });

  const rev1 = generateDayPlan({
    dateIso: '2026-11-27',
    items: [evtMid, splitTask],
    preferences,
    revision: 1,
  });

  const parts = rev1.blocks.filter((b) => b.sourceItemId === 'tsk_split');
  assert.equal(parts.length, 2); // 09:00-10:00 (60m), 11:00-12:00 (60m)

  // Skip only the first block (60m); leave the second block planned (60m)
  rev1.blocks = rev1.blocks.map((b) =>
    b.id === parts[0].id ? { ...b, status: 'skipped' } : b
  );

  const progressAfterSkip = computeTaskProgressSummary(splitTask, rev1);
  assert.equal(progressAfterSkip.completedMinutes, 0);
  assert.equal(progressAfterSkip.skippedMinutes, 60);
  assert.equal(progressAfterSkip.plannedMinutes, 60);

  // Delay recovery from 10:30 (+45m -> 11:15) keeps skipped 09:00-10:00 and schedules only remaining 60m
  const preview = previewDelayRecovery({
    plan: rev1,
    items: [evtMid, splitTask],
    preferences,
    delayMinutes: 45,
    baselineOffset: 10 * 60 + 30,
  });

  const movedSplit = preview.candidateBlocks.filter(
    (b) => b.sourceItemId === 'tsk_split'
  );
  assert.equal(movedSplit.length, 2);
  assert.equal(movedSplit[0].status, 'skipped');
  assert.equal(movedSplit[0].startTime, '09:00');
  assert.equal(movedSplit[1].status, 'planned');
  assert.equal(movedSplit[1].startTime, '11:15');
  assert.equal(movedSplit[1].endTime, '12:15');
});

test('delay recovery keeps fixed/completed/skipped/elapsed blocks, supports cancel, detects stale preview, and records history', () => {
  const storage = createMemoryStorage();
  const preferences = makeBasePreferences({
    wakeTime: '08:00',
    sleepTime: '12:30',
    transitionBufferMinutes: 10,
    breakPreferences: { everyMinutes: 180, durationMinutes: 0 },
  });

  const evtFixed = makeEvent({
    id: 'evt_fixed',
    title: 'Client demo',
    date: '2026-11-27',
    startTime: '10:30',
    endTime: '11:30',
  });
  const tskElapsed = makeTask({
    id: 'tsk_elapsed',
    title: 'Morning inbox',
    date: '2026-11-27',
    durationMinutes: 40,
    priority: 'high',
    deadline: '09:30',
  });
  const tskMoves = makeTask({
    id: 'tsk_moves',
    title: 'Prepare slides',
    date: '2026-11-27',
    durationMinutes: 45,
    priority: 'high',
    deadline: '12:30',
  });
  const tskDrops = makeTask({
    id: 'tsk_drops',
    title: 'Noon wrap-up',
    date: '2026-11-27',
    durationMinutes: 45,
    priority: 'low',
    deadline: '12:30',
  });

  const rev1 = generateDayPlan({
    dateIso: '2026-11-27',
    items: [evtFixed, tskElapsed, tskMoves, tskDrops],
    preferences,
    revision: 1,
  });

  // At 09:00, tskElapsed (08:00-08:40) is elapsed & still 'planned'; tskMoves (08:50-09:35) is upcoming; tskDrops (11:40-12:25) is upcoming
  // Delay +70 min from 09:00 -> cutoff 10:10 (so tskMoves moves to 11:40-12:25, and tskDrops loses its slot!)
  const preview = previewDelayRecovery({
    plan: rev1,
    items: [evtFixed, tskElapsed, tskMoves, tskDrops],
    preferences,
    delayMinutes: 70,
    baselineOffset: 9 * 60,
  });

  // Cancel: rev1 itself is unchanged
  assert.equal(rev1.blocks.find((b) => b.sourceItemId === 'tsk_moves')?.startTime, '08:50');

  // Earliest task-eligible slot at or after 10:10 is 10:10 (10m open before 10:20 buffer)
  assert.equal(preview.recoveryContext.resumeTime, '10:10');

  // Elapsed unfinished block stays visible at 08:00-08:40 and is NOT duplicated
  const elapsedBlocks = preview.candidateBlocks.filter(
    (b) => b.sourceItemId === 'tsk_elapsed'
  );
  assert.equal(elapsedBlocks.length, 1);
  assert.equal(elapsedBlocks[0].startTime, '08:00');
  assert.equal(elapsedBlocks[0].status, 'planned');

  // tskMoves moved -> old block labeled 'rescheduled', new block labeled 'planned' at 11:40-12:25
  assert.equal(preview.movedBlocks.length, 1);
  assert.equal(preview.movedBlocks[0].oldBlock.status, 'rescheduled');
  assert.equal(preview.movedBlocks[0].newBlocks[0].startTime, '11:40');
  assert.equal(preview.movedBlocks[0].newBlocks[0].status, 'planned');

  // tskDrops lost its slot -> appears in rescheduledBlocks & unscheduled Doesn't Fit
  assert.equal(preview.droppedBlocks.length, 1);
  assert.equal(preview.droppedBlocks[0].status, 'rescheduled');
  assert.ok(preview.unscheduled.some((u) => u.taskId === 'tsk_drops'));

  // Stale preview detection when block status changes before Apply
  const modifiedRev1 = {
    ...rev1,
    blocks: rev1.blocks.map((b) =>
      b.sourceItemId === 'tsk_elapsed' ? { ...b, status: 'completed' as const } : b
    ),
  };
  assert.notEqual(
    computePlanFingerprint(
      modifiedRev1,
      [evtFixed, tskElapsed, tskMoves, tskDrops],
      preferences
    ),
    preview.sourceFingerprint
  );

  // Apply recovery against original rev1, save, and verify revision history survives reload
  const rev2 = applyDelayRecoveryPreview({ preview, revision: 2 });
  const doc = createDefaultPlannerDocument('UTC');
  doc.preferences = preferences;
  doc.items = [evtFixed, tskElapsed, tskMoves, tskDrops];
  doc.plansByDate['2026-11-27'] = [rev1, rev2];

  assert.equal(savePlannerDocument(doc, storage).ok, true);
  const reloaded = loadPlannerDocument(storage);
  assert.equal(reloaded.status, 'loaded');
  const savedRevisions = reloaded.document.plansByDate['2026-11-27'];
  assert.equal(savedRevisions.length, 2);
  assert.equal(savedRevisions[0].blocks.find((b) => b.sourceItemId === 'tsk_moves')?.startTime, '08:50');
  assert.equal(savedRevisions[1].rescheduledBlocks.length, 2);
  assert.equal(savedRevisions[1].rescheduledBlocks[0].status, 'rescheduled');
});

test('overnight delay recovery uses dated post-midnight awake window and normalizes earlier v2 plans', () => {
  const storage = createMemoryStorage();
  const preferences = makeBasePreferences({
    wakeTime: '22:00',
    sleepTime: '04:00',
    transitionBufferMinutes: 10,
    breakPreferences: { everyMinutes: 180, durationMinutes: 0 },
  });

  const evtPreMidnight = makeEvent({
    id: 'evt_pre',
    title: 'Night briefing',
    date: '2026-11-27',
    startTime: '22:30',
    endTime: '23:55',
  });
  const evtOvernight = makeEvent({
    id: 'evt_night',
    title: 'Deploy check',
    date: '2026-11-28',
    startTime: '01:00',
    endTime: '01:30',
  });
  const tskNight = makeTask({
    id: 'tsk_night',
    title: 'Write post-deploy summary',
    date: '2026-11-27',
    durationMinutes: 40,
    earliestStart: '23:00',
  });

  const rev1 = generateDayPlan({
    dateIso: '2026-11-27',
    items: [evtPreMidnight, evtOvernight, tskNight],
    preferences,
    revision: 1,
  });

  // In rev1, tskNight is placed at 00:05-00:45 on 2026-11-28
  assert.equal(rev1.blocks.find((b) => b.sourceItemId === 'tsk_night')?.startTime, '00:05');

  // Simulate Milestone 3 v2 document on disk without `rescheduledBlocks` property
  const legacyV2 = {
    version: 2,
    timeZone: 'UTC',
    preferences,
    items: [evtPreMidnight, evtOvernight, tskNight],
    plansByDate: {
      '2026-11-27': [
        {
          id: rev1.id,
          date: rev1.date,
          revision: rev1.revision,
          generatedAt: rev1.generatedAt,
          inputSignature: rev1.inputSignature,
          awakeWindow: rev1.awakeWindow,
          blocks: rev1.blocks,
          conflicts: rev1.conflicts,
          unscheduled: rev1.unscheduled,
        },
      ],
    },
  };
  storage.setItem(PLANNER_STORAGE_KEY, JSON.stringify(legacyV2));

  const loaded = loadPlannerDocument(storage);
  assert.equal(loaded.status, 'loaded');
  const plan = loaded.document.plansByDate['2026-11-27'][0];
  assert.deepEqual(plan.rescheduledBlocks, []);

  // At 00:30 on Nov 28 (offset 1470), delay +45 min -> cutoff 01:15 on Nov 28,
  // colliding with Deploy check (01:00-01:30) + 10m buffer -> resumes at 01:40 Nov 28!
  const preview = previewDelayRecovery({
    plan,
    items: [evtPreMidnight, evtOvernight, tskNight],
    preferences,
    delayMinutes: 45,
    baselineOffset: 24 * 60 + 30,
  });

  assert.equal(preview.recoveryContext.asOfDate, '2026-11-28');
  assert.equal(preview.recoveryContext.asOfTime, '00:30');
  assert.equal(preview.recoveryContext.cutoffDate, '2026-11-28');
  assert.equal(preview.recoveryContext.cutoffTime, '01:15');
  assert.equal(preview.recoveryContext.resumeDate, '2026-11-28');
  assert.equal(preview.recoveryContext.resumeTime, '01:40');

  const movedTask = preview.candidateBlocks.find(
    (b) => b.sourceItemId === 'tsk_night'
  );
  assert.ok(movedTask);
  assert.equal(movedTask?.startDate, '2026-11-28');
  assert.equal(movedTask?.startTime, '01:40');
  assert.equal(movedTask?.endTime, '02:20');
});

test('backup export and restore round trip preserves time zone, IDs, outcomes, revisions, and rescheduled placements', () => {
  const filename = buildBackupFilename(new Date(2026, 10, 28));
  assert.equal(filename, 'dayweave-backup-2026-11-28.json');

  const preferences = makeBasePreferences({
    wakeTime: '08:00',
    sleepTime: '13:00',
    transitionBufferMinutes: 10,
    breakPreferences: { everyMinutes: 180, durationMinutes: 0 },
  });

  const evt = makeEvent({
    id: 'evt_keep_id',
    title: 'Client sync',
    date: '2026-11-27',
    startTime: '10:30',
    endTime: '11:30',
  });
  const tskDone = makeTask({
    id: 'tsk_done_id',
    title: 'Morning triage',
    date: '2026-11-27',
    durationMinutes: 30,
    priority: 'high',
    deadline: '09:30',
  });
  const tskSkip = makeTask({
    id: 'tsk_skip_id',
    title: 'Optional prep',
    date: '2026-11-27',
    durationMinutes: 30,
    priority: 'medium',
    deadline: '10:00',
  });
  const tskMoved = makeTask({
    id: 'tsk_moved_id',
    title: 'Write memo',
    date: '2026-11-27',
    durationMinutes: 45,
    priority: 'medium',
    deadline: '12:45',
  });

  const rev1 = generateDayPlan({
    dateIso: '2026-11-27',
    items: [evt, tskDone, tskSkip, tskMoved],
    preferences,
    revision: 1,
  });

  rev1.blocks = rev1.blocks.map((b) => {
    if (b.sourceItemId === 'tsk_done_id') return { ...b, status: 'completed' };
    if (b.sourceItemId === 'tsk_skip_id') return { ...b, status: 'skipped' };
    return b;
  });

  const preview = previewDelayRecovery({
    plan: rev1,
    items: [evt, tskDone, tskSkip, tskMoved],
    preferences,
    delayMinutes: 70,
    baselineOffset: 9 * 60,
  });
  const rev2 = applyDelayRecoveryPreview({ preview, revision: 2 });

  const originalDoc = createDefaultPlannerDocument('America/New_York');
  originalDoc.preferences = preferences;
  originalDoc.items = [evt, tskDone, tskSkip, tskMoved];
  originalDoc.plansByDate['2026-11-27'] = [rev1, rev2];

  const serialized = serializeBackup(originalDoc, '2026-11-28T00:50:00.000Z');
  const rawJson = JSON.parse(serialized) as Record<string, unknown>;
  assert.equal(rawJson.app, DAYWEAVE_BACKUP_APP);
  assert.equal(rawJson.kind, DAYWEAVE_BACKUP_KIND);
  assert.equal(rawJson.backupFormatVersion, DAYWEAVE_BACKUP_FORMAT_VERSION);

  const parsed = parseAndValidateBackup(serialized);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) throw new Error('Expected backup to validate');

  assert.equal(parsed.summary.timeZone, 'America/New_York');
  assert.equal(parsed.summary.itemCount, 4);
  assert.equal(parsed.summary.revisionCount, 2);
  assert.equal(parsed.summary.completedBlockCount, 2); // rev1 + rev2 each hold tsk_done_id completed
  assert.equal(parsed.summary.skippedBlockCount, 2); // rev1 + rev2 each hold tsk_skip_id skipped
  assert.equal(parsed.summary.rescheduledBlockCount, 1);

  // Save into a fresh profile storage and reload
  const freshStorage = createMemoryStorage();
  const saveRes = savePlannerDocument(parsed.summary.document, freshStorage);
  assert.equal(saveRes.ok, true);

  const reloaded = loadPlannerDocument(freshStorage);
  assert.equal(reloaded.status, 'loaded');
  assert.equal(reloaded.document.timeZone, 'America/New_York');
  assert.deepEqual(
    reloaded.document.items.map((i) => i.id),
    ['evt_keep_id', 'tsk_done_id', 'tsk_skip_id', 'tsk_moved_id']
  );

  const restoredRevisions = reloaded.document.plansByDate['2026-11-27'];
  assert.equal(restoredRevisions.length, 2);
  assert.equal(
    restoredRevisions[1].blocks.find((b) => b.sourceItemId === 'tsk_done_id')?.status,
    'completed'
  );
  assert.equal(
    restoredRevisions[1].blocks.find((b) => b.sourceItemId === 'tsk_skip_id')?.status,
    'skipped'
  );
  assert.equal(restoredRevisions[1].rescheduledBlocks.length, 1);
  assert.equal(restoredRevisions[1].rescheduledBlocks[0].status, 'rescheduled');
  assert.equal(restoredRevisions[1].recoveryContext?.delayMinutes, 70);
});

test('backup restore migrates legacy v1 documents and rejects malformed, unrelated, and unsupported files', () => {
  const legacyV1: PlannerDocumentV1 = {
    version: 1,
    timeZone: 'Europe/London',
    preferences: makeBasePreferences({ wakeTime: '08:30', sleepTime: '23:30' }),
    items: [
      makeEvent({
        id: 'evt_legacy',
        title: 'Legacy event',
        date: '2026-11-27',
        startTime: '09:00',
        endTime: '10:00',
      }),
    ],
  };

  // Raw legacy v1 document
  const v1RawResult = parseAndValidateBackup(JSON.stringify(legacyV1));
  assert.equal(v1RawResult.ok, true);
  if (v1RawResult.ok) {
    assert.equal(v1RawResult.summary.document.version, 2);
    assert.equal(v1RawResult.summary.document.timeZone, 'Europe/London');
    assert.equal(v1RawResult.summary.document.items[0].id, 'evt_legacy');
  }

  // Legacy v1 wrapped in backup envelope
  const v1EnvelopeResult = parseAndValidateBackup(
    JSON.stringify({
      app: DAYWEAVE_BACKUP_APP,
      kind: DAYWEAVE_BACKUP_KIND,
      backupFormatVersion: DAYWEAVE_BACKUP_FORMAT_VERSION,
      exportedAt: '2026-11-28T00:00:00.000Z',
      document: legacyV1,
    })
  );
  assert.equal(v1EnvelopeResult.ok, true);
  if (v1EnvelopeResult.ok) {
    assert.equal(v1EnvelopeResult.summary.document.version, 2);
    assert.equal(v1EnvelopeResult.summary.itemCount, 1);
  }

  // Malformed JSON
  const malformed = parseAndValidateBackup('{broken json');
  assert.equal(malformed.ok, false);

  // Unrelated JSON file
  const unrelated = parseAndValidateBackup(
    JSON.stringify({ name: 'some-other-app', scripts: { dev: 'vite' } })
  );
  assert.equal(unrelated.ok, false);

  // Unsupported backup format version
  const unsupportedFormat = parseAndValidateBackup(
    JSON.stringify({
      app: DAYWEAVE_BACKUP_APP,
      kind: DAYWEAVE_BACKUP_KIND,
      backupFormatVersion: 99,
      document: createDefaultPlannerDocument('UTC'),
    })
  );
  assert.equal(unsupportedFormat.ok, false);
  if (!unsupportedFormat.ok) {
    assert.match(unsupportedFormat.error, /Unsupported DayWeave backup format version/i);
  }

  // Unsupported planner document version
  const unsupportedDocVersion = parseAndValidateBackup(
    JSON.stringify({
      app: DAYWEAVE_BACKUP_APP,
      kind: DAYWEAVE_BACKUP_KIND,
      backupFormatVersion: 1,
      document: { version: 99, timeZone: 'UTC', preferences: {}, items: [] },
    })
  );
  assert.equal(unsupportedDocVersion.ok, false);
  if (!unsupportedDocVersion.ok) {
    assert.match(unsupportedDocVersion.error, /Unsupported planner document version/i);
  }
});

test('failed backup write leaves existing stored planner data untouched', () => {
  const existingDoc = createDefaultPlannerDocument('Asia/Kolkata');
  existingDoc.items = [
    makeTask({
      id: 'tsk_existing',
      title: 'Existing task',
      date: '2026-11-27',
      durationMinutes: 30,
    }),
  ];

  const store = new Map<string, string>([
    [PLANNER_STORAGE_KEY, JSON.stringify(existingDoc)],
  ]);

  const quotaFailingStorage: StorageLike = {
    getItem: (key) => store.get(key) ?? null,
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  };

  const newDoc = createDefaultPlannerDocument('America/Chicago');
  const writeResult = savePlannerDocument(newDoc, quotaFailingStorage);
  assert.equal(writeResult.ok, false);

  // Existing stored data remains completely intact
  const stillLoaded = loadPlannerDocument(quotaFailingStorage);
  assert.equal(stillLoaded.status, 'loaded');
  assert.equal(stillLoaded.document.timeZone, 'Asia/Kolkata');
  assert.equal(stillLoaded.document.items[0].id, 'tsk_existing');
});

test('duplicate-ID restore validation rejects v1 and v2 documents with colliding item IDs', () => {
  const preferences = makeBasePreferences({
    wakeTime: '08:00',
    sleepTime: '22:00',
  });

  const duplicateV2Doc = createDefaultPlannerDocument('UTC');
  duplicateV2Doc.preferences = preferences;
  duplicateV2Doc.items = [
    makeTask({
      id: 'dup_item',
      title: 'First task',
      date: '2026-11-28',
      durationMinutes: 30,
    }),
    makeTask({
      id: 'dup_item',
      title: 'Second task',
      date: '2026-11-28',
      durationMinutes: 45,
    }),
  ];

  const v2EnvelopeRejected = parseAndValidateBackup(serializeBackup(duplicateV2Doc));
  assert.equal(v2EnvelopeRejected.ok, false);

  const v2RawRejected = parseAndValidateBackup(JSON.stringify(duplicateV2Doc));
  assert.equal(v2RawRejected.ok, false);

  const duplicateV1Doc: PlannerDocumentV1 = {
    version: 1,
    timeZone: 'UTC',
    preferences,
    items: [
      makeEvent({
        id: 'dup_v1',
        title: 'Duplicate event',
        date: '2026-11-28',
        startTime: '09:00',
        endTime: '10:00',
      }),
      makeTask({
        id: 'dup_v1',
        title: 'Duplicate task',
        date: '2026-11-28',
        durationMinutes: 30,
      }),
    ],
  };

  const v1RawRejected = parseAndValidateBackup(JSON.stringify(duplicateV1Doc));
  assert.equal(v1RawRejected.ok, false);

  const v1EnvelopeRejected = parseAndValidateBackup(
    JSON.stringify({
      app: DAYWEAVE_BACKUP_APP,
      kind: DAYWEAVE_BACKUP_KIND,
      backupFormatVersion: DAYWEAVE_BACKUP_FORMAT_VERSION,
      exportedAt: '2026-11-28T00:00:00.000Z',
      document: duplicateV1Doc,
    })
  );
  assert.equal(v1EnvelopeRejected.ok, false);
});

test('regenerating after recovery preserves recovery cutoff, fixed events, and recorded outcomes, and uses max(now, cutoff)', () => {
  const dateIso = '2026-11-28';
  const preferences = makeBasePreferences({
    wakeTime: '08:00',
    sleepTime: '18:00',
    recurringBlocks: [],
    transitionBufferMinutes: 0,
    breakPreferences: { everyMinutes: 300, durationMinutes: 0 },
  });

  const evt = makeEvent({
    id: 'evt_standup',
    title: 'Standup',
    date: dateIso,
    startTime: '12:00',
    endTime: '12:30',
  });
  const tskDone = makeTask({
    id: 'tsk_done',
    title: 'Done task',
    date: dateIso,
    durationMinutes: 30,
    priority: 'high',
  });
  const tskSkip = makeTask({
    id: 'tsk_skip',
    title: 'Skipped task',
    date: dateIso,
    durationMinutes: 30,
    priority: 'high',
  });
  const tskPlanned = makeTask({
    id: 'tsk_planned',
    title: 'Existing flexible task',
    date: dateIso,
    durationMinutes: 60,
    priority: 'medium',
  });

  const rev1 = generateDayPlan({
    dateIso,
    items: [evt, tskDone, tskSkip, tskPlanned],
    preferences,
    revision: 1,
  });

  rev1.blocks = rev1.blocks.map((block) => {
    if (block.sourceItemId === 'tsk_done') return { ...block, status: 'completed' };
    if (block.sourceItemId === 'tsk_skip') return { ...block, status: 'skipped' };
    return block;
  });

  // Baseline 09:30 + 90m delay -> cutoff 11:00
  const preview = previewDelayRecovery({
    plan: rev1,
    items: [evt, tskDone, tskSkip, tskPlanned],
    preferences,
    delayMinutes: 90,
    baselineOffset: 9 * 60 + 30,
  });
  const rev2 = applyDelayRecoveryPreview({ preview, revision: 2 });
  assert.equal(rev2.recoveryContext?.cutoffTime, '11:00');

  // Add a new task and regenerate while now (10:00) is earlier than recovery cutoff (11:00)
  const tskNew = makeTask({
    id: 'tsk_new',
    title: 'Added after recovery',
    date: dateIso,
    durationMinutes: 30,
    priority: 'low',
  });
  const itemsAfterAdd = [evt, tskDone, tskSkip, tskPlanned, tskNew];

  const rev3 = generateDayPlan({
    dateIso,
    items: itemsAfterAdd,
    preferences,
    revision: 3,
    existingPlan: rev2,
    minTaskStartOffset: 10 * 60,
  });

  assert.equal(rev3.recoveryContext?.cutoffTime, '11:00');
  assert.equal(rev3.blocks.find((b) => b.sourceItemId === 'evt_standup')?.startTime, '12:00');
  assert.equal(rev3.blocks.find((b) => b.sourceItemId === 'tsk_done')?.status, 'completed');
  assert.equal(rev3.blocks.find((b) => b.sourceItemId === 'tsk_skip')?.status, 'skipped');

  const plannedAfterRev3 = rev3.blocks.filter(
    (b) => b.kind === 'task' && b.status === 'planned'
  );
  assert.equal(plannedAfterRev3.length, 2);
  for (const block of plannedAfterRev3) {
    assert.ok(
      block.startTime >= '11:00',
      `Expected ${block.title} to start at/after 11:00, got ${block.startTime}`
    );
  }

  // Regenerate again when now (13:00) is later than preserved recovery cutoff (11:00)
  const tskLater = makeTask({
    id: 'tsk_later',
    title: 'Late afternoon task',
    date: dateIso,
    durationMinutes: 30,
    priority: 'low',
  });
  const rev4 = generateDayPlan({
    dateIso,
    items: [...itemsAfterAdd, tskLater],
    preferences,
    revision: 4,
    existingPlan: rev3,
    minTaskStartOffset: 13 * 60,
  });

  assert.equal(rev4.recoveryContext?.cutoffTime, '11:00');
  const addedLaterBlock = rev4.blocks.find((b) => b.sourceItemId === 'tsk_later');
  assert.ok(addedLaterBlock);
  assert.ok(addedLaterBlock.startTime >= '13:00');
});

test('generating today uses current clock floor while future-day planning stays independent of today clock', () => {
  const now = new Date(2026, 10, 28, 13, 30, 0); // 2026-11-28 13:30 local
  const todayIso = formatIsoLocalDate(now);
  const futureIso = formatIsoLocalDate(addDays(now, 1));

  const preferences = makeBasePreferences({
    wakeTime: '08:00',
    sleepTime: '20:00',
    recurringBlocks: [],
    transitionBufferMinutes: 0,
    breakPreferences: { everyMinutes: 300, durationMinutes: 0 },
  });

  const todayTask = makeTask({
    id: 'tsk_today',
    title: 'Today task',
    date: todayIso,
    durationMinutes: 45,
  });
  const futureTask = makeTask({
    id: 'tsk_future',
    title: 'Future task',
    date: futureIso,
    durationMinutes: 45,
  });

  const todayPlan = generateDayPlan({
    dateIso: todayIso,
    items: [todayTask, futureTask],
    preferences,
    revision: 1,
    minTaskStartOffset: resolveDefaultDelayBaselineOffset(todayIso, preferences, now),
  });

  const futurePlan = generateDayPlan({
    dateIso: futureIso,
    items: [todayTask, futureTask],
    preferences,
    revision: 1,
  });

  const todayBlock = todayPlan.blocks.find((b) => b.sourceItemId === 'tsk_today');
  const futureBlock = futurePlan.blocks.find((b) => b.sourceItemId === 'tsk_future');

  assert.equal(todayBlock?.startTime, '13:30');
  assert.equal(todayBlock?.endTime, '14:15');
  assert.equal(futureBlock?.startTime, '08:00');
  assert.equal(futureBlock?.endTime, '08:45');
});

test('two tabs opened before either saves serialize via lock and reject stale saves without silent overwrite', async () => {
  const sharedStorage = createMemoryStorage();

  // Serializing async lock simulating Web Locks API across two tabs
  let lockTail: Promise<void> = Promise.resolve();
  const lockCalls: string[] = [];
  const serializedLock: LockManagerLike = {
    async request<T>(name: string, callback: () => Promise<T> | T): Promise<T> {
      lockCalls.push(name);
      const prev = lockTail;
      let release!: () => void;
      lockTail = new Promise<void>((resolve) => {
        release = resolve;
      });
      await prev;
      try {
        return await callback();
      } finally {
        release();
      }
    },
  };

  // Both tabs load before either saves
  const tabALoad = loadPlannerDocument(sharedStorage);
  const tabBLoad = loadPlannerDocument(sharedStorage);
  assert.equal(tabALoad.rawStoredValue, null);
  assert.equal(tabBLoad.rawStoredValue, null);

  const docA = {
    ...tabALoad.document,
    items: [
      makeTask({
        id: 'tsk_tab_a',
        title: 'Tab A task',
        date: '2026-11-28',
        durationMinutes: 30,
      }),
    ],
  };
  const docB = {
    ...tabBLoad.document,
    items: [
      makeTask({
        id: 'tsk_tab_b',
        title: 'Tab B task',
        date: '2026-11-28',
        durationMinutes: 45,
      }),
    ],
  };

  // Simultaneous saves from both tabs
  const [resA, resB] = await Promise.all([
    savePlannerDocumentGuarded(
      docA,
      { expectedRaw: tabALoad.rawStoredValue },
      sharedStorage,
      serializedLock
    ),
    savePlannerDocumentGuarded(
      docB,
      { expectedRaw: tabBLoad.rawStoredValue },
      sharedStorage,
      serializedLock
    ),
  ]);

  assert.equal(lockCalls.length, 2);
  assert.equal(resA.ok, true);
  assert.equal(resB.ok, false);
  if (!resB.ok) {
    assert.equal(resB.stale, true);
    assert.match(resB.error, /Reload this tab/i);
  }

  // Tab A's data remains intact; Tab B did not overwrite it
  const after = loadPlannerDocument(sharedStorage);
  assert.equal(after.status, 'loaded');
  assert.deepEqual(
    after.document.items.map((i) => i.id),
    ['tsk_tab_a']
  );

  // Subsequent save from Tab A with its updated savedRaw succeeds; fallback without lock also catches stale save
  if (resA.ok) {
    const docA2 = {
      ...docA,
      items: [
        ...docA.items,
        makeTask({
          id: 'tsk_tab_a2',
          title: 'Tab A second task',
          date: '2026-11-28',
          durationMinutes: 20,
        }),
      ],
    };
    const resA2 = await savePlannerDocumentGuarded(
      docA2,
      { expectedRaw: resA.savedRaw },
      sharedStorage,
      null
    );
    assert.equal(resA2.ok, true);

    const staleFallback = await savePlannerDocumentGuarded(
      docB,
      { expectedRaw: resA.savedRaw },
      sharedStorage,
      null
    );
    assert.equal(staleFallback.ok, false);
    if (!staleFallback.ok) {
      assert.equal(staleFallback.stale, true);
    }
  }
});

test('storage event helper warns only when planner storage changes relative to expectedRaw', () => {
  const localRef = {};
  assert.equal(
    didAnotherTabModifyPlannerStorage(
      { key: PLANNER_STORAGE_KEY, newValue: '{"version":2}', storageArea: localRef },
      null,
      localRef
    ),
    true
  );
  assert.equal(
    didAnotherTabModifyPlannerStorage(
      { key: PLANNER_STORAGE_KEY, newValue: '{"version":2}', storageArea: localRef },
      '{"version":2}',
      localRef
    ),
    false
  );
  assert.equal(
    didAnotherTabModifyPlannerStorage(
      { key: 'unrelated.key', newValue: 'abc', storageArea: localRef },
      null,
      localRef
    ),
    false
  );
  assert.equal(
    didAnotherTabModifyPlannerStorage(
      { key: null, newValue: null, storageArea: localRef },
      '{"version":2}',
      localRef
    ),
    true
  );
});

test('rejects imported plans whose date disagrees with their plansByDate key while keeping valid history', () => {
  const preferences = makeBasePreferences();
  const plan = generateDayPlan({
    dateIso: '2026-11-27',
    items: [
      makeTask({
        id: 'tsk_hist',
        title: 'History task',
        date: '2026-11-27',
        durationMinutes: 30,
      }),
    ],
    preferences,
    revision: 1,
  });

  const mismatchedDoc = createDefaultPlannerDocument('UTC');
  mismatchedDoc.preferences = preferences;
  mismatchedDoc.plansByDate = {
    '2026-11-28': [plan], // plan.date is '2026-11-27'
  };

  assert.equal(parseAndValidateBackup(serializeBackup(mismatchedDoc)).ok, false);
  assert.equal(parseAndValidateBackup(JSON.stringify(mismatchedDoc)).ok, false);

  // Matching key keeps full revision history intact
  const rev2 = generateDayPlan({
    dateIso: '2026-11-27',
    items: mismatchedDoc.items,
    preferences,
    revision: 2,
    existingPlan: plan,
  });
  const validDoc = createDefaultPlannerDocument('UTC');
  validDoc.preferences = preferences;
  validDoc.plansByDate = { '2026-11-27': [plan, rev2] };

  const validBackup = parseAndValidateBackup(serializeBackup(validDoc));
  assert.equal(validBackup.ok, true);
  if (validBackup.ok) {
    assert.equal(validBackup.summary.revisionCount, 2);
    assert.equal(validBackup.summary.document.plansByDate['2026-11-27']?.length, 2);
  }
});

test('local inbox parser produces an editable draft without mutating planner items', () => {
  const baseDate = new Date(2026, 10, 29, 10, 0, 0);

  const taskDraft = parseInboxMessage('DBMS quiz · tomorrow 4:00 PM · 40 min', baseDate, 45);
  assert.ok(taskDraft);
  assert.equal(taskDraft?.kind, 'flexible_task');
  assert.equal(taskDraft?.title, 'DBMS quiz');
  assert.equal(taskDraft?.date, '2026-11-30');
  assert.equal(taskDraft?.deadline, '16:00');
  assert.equal(taskDraft?.durationMinutes, 40);
  assert.equal(taskDraft?.sourceLabel, 'Pasted text');

  const meetingDraft = parseInboxMessage('Mentor check-in · 2:30 PM · 30 min', baseDate, 45);
  assert.ok(meetingDraft);
  assert.equal(meetingDraft?.kind, 'fixed_event');
  assert.equal(meetingDraft?.date, '2026-11-29');
  assert.equal(meetingDraft?.startTime, '14:30');
  assert.equal(meetingDraft?.endTime, '15:00');
});
