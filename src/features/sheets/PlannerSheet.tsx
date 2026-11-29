import { useEffect, useRef, useState, type FormEvent } from 'react';
import { MANUAL_SOURCE, createStableId } from '../../planner/defaults.ts';
import {
  formatClockFromDayOffset,
  previewDelayRecovery,
  resolveDefaultDelayBaselineOffset,
} from '../../planner/scheduler.ts';
import type {
  DayPlan,
  DelayRecoveryPreview,
  FixedEventFormValues,
  FlexibleTaskFormValues,
  ItemKind,
  PlannerItem,
  PlannerPreferences,
  PreferencesFormValues,
  RecurringBlock,
  TaskPriority,
} from '../../planner/types.ts';
import {
  type FixedEventErrors,
  type FlexibleTaskErrors,
  type PreferencesValidationErrors,
  describeSleepWindow,
  parseClockTimeMinutes,
  validateFixedEventInput,
  validateFlexibleTaskInput,
  validatePreferencesInput,
} from '../../planner/validation.ts';
import type { InboxDraft } from '../inbox/parseInboxMessage.ts';
import { exposeTaskAssignment, getTaskAssignment, recordFirstTaskSaved, type Assignment } from './taskExperiment.ts';
import { createSaveGate, startAssignment } from './taskAttempt.ts';
import {
  formatClock12Hour,
  formatCompactMonthDay,
} from '../today/timelineHelpers.ts';

export type ActiveSheetState =
  | {
      kind: 'item';
      mode: 'new' | 'edit' | 'editInbox' | 'scheduleInbox';
      dateIso: string;
      initialKind: ItemKind;
      item: PlannerItem | null;
      draft: InboxDraft | null;
    }
  | { kind: 'conflicts'; dateIso: string }
  | { kind: 'delay'; dateIso: string }
  | { kind: 'routine' }
  | { kind: 'paste' };

interface PlannerSheetProps {
  sheet: ActiveSheetState | null;
  openerElement: HTMLElement | null;
  items: PlannerItem[];
  preferences: PlannerPreferences;
  plansByDate: Record<string, DayPlan[]>;
  saveError: string | null;
  isStaleSaveError: boolean;
  onClose: () => void;
  onSwitchSheet: (next: ActiveSheetState) => void;
  onSaveItem: (item: PlannerItem) => Promise<boolean>;
  onDeleteItem: (itemId: string) => Promise<boolean>;
  onSavePreferences: (preferences: PlannerPreferences) => Promise<boolean>;
  onApplyRecovery: (
    dateIso: string,
    preview: DelayRecoveryPreview
  ) => Promise<boolean>;
  onSaveInboxDraft: (draft: InboxDraft) => void;
  onConfirmScheduleInbox: (
    draftId: string,
    item: PlannerItem,
    scheduleNow: boolean
  ) => Promise<boolean>;
  onParsePaste: (rawText: string) => void;
}

const MINUTES_PER_DAY = 24 * 60;

const TASK_PRESETS = [
  { title: 'DSA practice', durationMinutes: '30' },
  { title: 'DBMS revision', durationMinutes: '25' },
  { title: 'Project work', durationMinutes: '45' },
] as const;

export function PlannerSheet({
  sheet,
  openerElement,
  items,
  preferences,
  plansByDate,
  saveError,
  isStaleSaveError,
  onClose,
  onSwitchSheet,
  onSaveItem,
  onDeleteItem,
  onSavePreferences,
  onApplyRecovery,
  onSaveInboxDraft,
  onConfirmScheduleInbox,
  onParsePaste,
}: PlannerSheetProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const wasOpenRef = useRef(false);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (sheet && !wasOpenRef.current) {
      openerRef.current =
        openerElement ??
        (document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null);
      if (!dialog.open) {
        dialog.showModal();
      }
      wasOpenRef.current = true;
      requestAnimationFrame(() => {
        const firstControl = dialog.querySelector<HTMLElement>(
          'form input:not([disabled]):not([hidden]), form textarea:not([disabled]), form select:not([disabled]), button'
        );
        firstControl?.focus();
      });
    } else if (!sheet && wasOpenRef.current) {
      if (dialog.open) {
        dialog.close();
      }
      wasOpenRef.current = false;
      const target = openerRef.current;
      openerRef.current = null;
      requestAnimationFrame(() => {
        if (target && target.isConnected) {
          target.focus();
        } else {
          document.getElementById('main')?.focus({ preventScroll: true });
        }
      });
    }
  }, [sheet, openerElement]);

  const titleText = !sheet
    ? ''
    : sheet.kind === 'item'
      ? sheet.mode === 'editInbox'
        ? 'Edit extracted details'
        : sheet.mode === 'scheduleInbox'
          ? 'Schedule Inbox item'
          : sheet.item
            ? 'Edit item'
            : 'Add to your planner'
      : sheet.kind === 'conflicts'
        ? 'Resolve overlaps'
        : sheet.kind === 'delay'
          ? 'Delay recovery'
          : sheet.kind === 'routine'
            ? 'Edit daily routine'
            : 'Paste a message';

  return (
    <dialog
      ref={dialogRef}
      className="sheet"
      aria-labelledby="sheet-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) {
          onClose();
        }
      }}
    >
      {sheet && (
        <>
          <div className="row">
            <h2 id="sheet-title">{titleText}</h2>
            <button type="button" onClick={onClose}>
              Close
            </button>
          </div>

          {saveError && (
            <div className="alert top-alert" role="alert">
              <p>{saveError}</p>
              {isStaleSaveError && (
                <div className="wrap">
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                  >
                    Reload tab
                  </button>
                </div>
              )}
            </div>
          )}

          {sheet.kind === 'item' && (
            <ItemSheetBody
              key={`${sheet.mode}-${sheet.item?.id ?? sheet.draft?.id ?? sheet.dateIso}`}
              sheet={sheet}
              defaultDuration={preferences.breakPreferences.everyMinutes}
              onClose={onClose}
              onSaveItem={onSaveItem}
              onDeleteItem={onDeleteItem}
              onSaveInboxDraft={onSaveInboxDraft}
              onConfirmScheduleInbox={onConfirmScheduleInbox}
            />
          )}

          {sheet.kind === 'conflicts' && (
            <ConflictSheetBody
              dateIso={sheet.dateIso}
              items={items}
              plansByDate={plansByDate}
              onEditItem={(item) =>
                onSwitchSheet({
                  kind: 'item',
                  mode: 'edit',
                  dateIso: item.date,
                  initialKind: item.kind,
                  item,
                  draft: null,
                })
              }
              onOpenRoutine={() => onSwitchSheet({ kind: 'routine' })}
            />
          )}

          {sheet.kind === 'delay' && (
            <DelaySheetBody
              key={sheet.dateIso}
              dateIso={sheet.dateIso}
              items={items}
              preferences={preferences}
              plansByDate={plansByDate}
              onApplyRecovery={onApplyRecovery}
              onClose={onClose}
            />
          )}

          {sheet.kind === 'routine' && (
            <RoutineSheetBody
              preferences={preferences}
              onSavePreferences={onSavePreferences}
              onClose={onClose}
            />
          )}

          {sheet.kind === 'paste' && (
            <PasteSheetBody onParsePaste={onParsePaste} />
          )}
        </>
      )}
    </dialog>
  );
}

function ItemSheetBody({
  sheet,
  defaultDuration,
  onClose,
  onSaveItem,
  onDeleteItem,
  onSaveInboxDraft,
  onConfirmScheduleInbox,
}: {
  sheet: Extract<ActiveSheetState, { kind: 'item' }>;
  defaultDuration: number;
  onClose: () => void;
  onSaveItem: (item: PlannerItem) => Promise<boolean>;
  onDeleteItem: (itemId: string) => Promise<boolean>;
  onSaveInboxDraft: (draft: InboxDraft) => void;
  onConfirmScheduleInbox: (
    draftId: string,
    item: PlannerItem,
    scheduleNow: boolean
  ) => Promise<boolean>;
}) {
  const isEditingSaved = sheet.mode === 'edit' && sheet.item !== null;
  const draft = sheet.draft;
  const existing = sheet.item;
  const eligible = sheet.mode === 'new' && sheet.initialKind === 'flexible_task' && !draft;
  const [assignmentState, setAssignmentState] = useState<
    { status: 'loading' } | { status: 'ready'; assignment: Assignment | null }
  >(() => eligible ? { status: 'loading' } : { status: 'ready', assignment: null });
  const assignment = assignmentState.status === 'ready' ? assignmentState.assignment : null;
  const firstAttemptRef = useRef(false);
  const saveGateRef = useRef(createSaveGate());
  const activeRef = useRef(true);

  useEffect(() => {
    activeRef.current = true;
    const cancel = eligible ? startAssignment(getTaskAssignment, (result) => {
      setAssignmentState({ status: 'ready', assignment: result });
    }, 2000) : () => {};
    return () => { activeRef.current = false; cancel(); };
  }, [eligible]);

  const [kind, setKind] = useState<ItemKind>(() =>
    existing ? existing.kind : draft ? draft.kind : sheet.initialKind
  );

  useEffect(() => {
    if (assignment && kind === 'flexible_task' && !firstAttemptRef.current) {
      firstAttemptRef.current = exposeTaskAssignment(assignment);
    }
  }, [assignment, kind]);

  const [eventValues, setEventValues] = useState<FixedEventFormValues>(() => {
    if (existing && existing.kind === 'fixed_event') {
      return {
        title: existing.title,
        date: existing.date,
        startTime: existing.startTime,
        endTime: existing.endTime,
        notes: existing.notes,
      };
    }
    if (draft) {
      return {
        title: draft.title,
        date: draft.date,
        startTime: draft.startTime || '09:00',
        endTime: draft.endTime || '09:45',
        notes: draft.notes,
      };
    }
    return {
      title: '',
      date: sheet.dateIso,
      startTime: '09:00',
      endTime: '10:00',
      notes: '',
    };
  });

  const [taskValues, setTaskValues] = useState<FlexibleTaskFormValues>(() => {
    if (existing && existing.kind === 'flexible_task') {
      return {
        title: existing.title,
        date: existing.date,
        durationMinutes: String(existing.durationMinutes),
        earliestStart: existing.earliestStart ?? '',
        deadline: existing.deadline ?? '',
        priority: existing.priority,
        allowSplit: existing.allowSplit,
        notes: existing.notes,
      };
    }
    if (draft) {
      return {
        title: draft.title,
        date: draft.date,
        durationMinutes: String(draft.durationMinutes),
        earliestStart: '',
        deadline: draft.deadline,
        priority: draft.priority,
        allowSplit: draft.allowSplit,
        notes: draft.notes,
      };
    }
    return {
      title: '',
      date: sheet.dateIso,
      durationMinutes: String(Math.min(180, Math.max(15, defaultDuration))),
      earliestStart: '',
      deadline: '',
      priority: 'medium',
      allowSplit: false,
      notes: '',
    };
  });

  const [eventErrors, setEventErrors] = useState<FixedEventErrors>({});
  const [taskErrors, setTaskErrors] = useState<FlexibleTaskErrors>({});

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const nowIso = new Date().toISOString();

    if (kind === 'fixed_event') {
      const validation = validateFixedEventInput(eventValues);
      if (!validation.ok) {
        setEventErrors(validation.errors);
        return;
      }
      setEventErrors({});

      if (sheet.mode === 'editInbox' && draft) {
        const startMin = parseClockTimeMinutes(validation.value.startTime) ?? 0;
        const endMin = parseClockTimeMinutes(validation.value.endTime) ?? 0;
        onSaveInboxDraft({
          ...draft,
          kind: 'fixed_event',
          title: validation.value.title,
          date: validation.value.date,
          startTime: validation.value.startTime,
          endTime: validation.value.endTime,
          durationMinutes: Math.max(1, endMin - startMin),
          notes: validation.value.notes,
        });
        onClose();
        return;
      }

      const item: PlannerItem = {
        id: existing ? existing.id : createStableId('evt'),
        kind: 'fixed_event',
        title: validation.value.title,
        date: validation.value.date,
        startTime: validation.value.startTime,
        endTime: validation.value.endTime,
        notes: validation.value.notes,
        source: existing ? existing.source : MANUAL_SOURCE,
        createdAt: existing ? existing.createdAt : nowIso,
        updatedAt: nowIso,
      };

      const ok =
        sheet.mode === 'scheduleInbox' && draft
          ? await onConfirmScheduleInbox(draft.id, item, true)
          : await onSaveItem(item);
      if (ok) onClose();
      return;
    }

    const validation = validateFlexibleTaskInput(taskValues);
    if (!validation.ok) {
      setTaskErrors(validation.errors);
      return;
    }
    setTaskErrors({});

    if (sheet.mode === 'editInbox' && draft) {
      onSaveInboxDraft({
        ...draft,
        kind: 'flexible_task',
        title: validation.value.title,
        date: validation.value.date,
        durationMinutes: validation.value.durationMinutes,
        deadline: validation.value.deadline ?? '',
        priority: validation.value.priority,
        allowSplit: validation.value.allowSplit,
        notes: validation.value.notes,
      });
      onClose();
      return;
    }

    const item: PlannerItem = {
      id: existing ? existing.id : createStableId('tsk'),
      kind: 'flexible_task',
      title: validation.value.title,
      date: validation.value.date,
      durationMinutes: validation.value.durationMinutes,
      earliestStart: validation.value.earliestStart,
      deadline: validation.value.deadline,
      priority: validation.value.priority,
      allowSplit: validation.value.allowSplit,
      notes: validation.value.notes,
      source: existing ? existing.source : MANUAL_SOURCE,
      createdAt: existing ? existing.createdAt : nowIso,
      updatedAt: nowIso,
    };

    const ok = await saveGateRef.current(
      () => sheet.mode === 'scheduleInbox' && draft
        ? onConfirmScheduleInbox(draft.id, item, true)
        : onSaveItem(item),
      () => {
        if (activeRef.current && firstAttemptRef.current) {
          firstAttemptRef.current = false;
          recordFirstTaskSaved();
        }
      },
    );
    if (ok && activeRef.current) onClose();
  };

  const firstError =
    kind === 'fixed_event'
      ? eventErrors.title ??
        eventErrors.date ??
        eventErrors.startTime ??
        eventErrors.endTime ??
        null
      : taskErrors.title ??
        taskErrors.date ??
        taskErrors.durationMinutes ??
        taskErrors.earliestStart ??
        taskErrors.deadline ??
        null;

  if (assignmentState.status === 'loading') return <p role="status">Preparing task form…</p>;

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate>
      {!isEditingSaved && (
        <label>
          Item type
          <select
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as ItemKind);
              setEventErrors({});
              setTaskErrors({});
            }}
          >
            <option value="flexible_task">Flexible task</option>
            <option value="fixed_event">Fixed event</option>
          </select>
        </label>
      )}

      {kind === 'fixed_event' ? (
        <div className="fields">
          <label>
            Title
            <input
              type="text"
              required
              maxLength={100}
              value={eventValues.title}
              placeholder="e.g. Team standup"
              onChange={(e) => {
                setEventValues((prev) => ({ ...prev, title: e.target.value }));
                setEventErrors((prev) => ({ ...prev, title: undefined }));
              }}
            />
          </label>

          <label>
            Plan day
            <input
              type="date"
              required
              value={eventValues.date}
              onChange={(e) => {
                setEventValues((prev) => ({ ...prev, date: e.target.value }));
                setEventErrors((prev) => ({ ...prev, date: undefined }));
              }}
            />
          </label>

          <div className="two">
            <label>
              Start time
              <input
                type="time"
                required
                value={eventValues.startTime}
                onChange={(e) => {
                  setEventValues((prev) => ({
                    ...prev,
                    startTime: e.target.value,
                  }));
                  setEventErrors((prev) => ({
                    ...prev,
                    startTime: undefined,
                    endTime: undefined,
                  }));
                }}
              />
            </label>

            <label>
              End time
              <input
                type="time"
                required
                value={eventValues.endTime}
                onChange={(e) => {
                  setEventValues((prev) => ({
                    ...prev,
                    endTime: e.target.value,
                  }));
                  setEventErrors((prev) => ({ ...prev, endTime: undefined }));
                }}
              />
            </label>
          </div>

          <label>
            Notes (optional)
            <textarea
              value={eventValues.notes}
              placeholder="Location or prep details"
              onChange={(e) =>
                setEventValues((prev) => ({ ...prev, notes: e.target.value }))
              }
            />
          </label>
        </div>
      ) : (
        <div className="fields">
          {eligible && assignment?.mode === 'presets' && (
            <fieldset className="task-presets">
              <legend>Quick presets (optional)</legend>
              <div className="wrap">
                {TASK_PRESETS.map((preset) => (
                  <button
                    key={preset.title}
                    type="button"
                    onClick={() => {
                      setTaskValues((prev) => ({
                        ...prev,
                        title: preset.title,
                        durationMinutes: preset.durationMinutes,
                      }));
                      setTaskErrors((prev) => ({
                        ...prev,
                        title: undefined,
                        durationMinutes: undefined,
                      }));
                    }}
                  >
                    {preset.title} · {preset.durationMinutes} min
                  </button>
                ))}
              </div>
            </fieldset>
          )}

          <label>
            Title
            <input
              type="text"
              required
              maxLength={100}
              value={taskValues.title}
              placeholder="e.g. Draft project proposal"
              onChange={(e) => {
                setTaskValues((prev) => ({ ...prev, title: e.target.value }));
                setTaskErrors((prev) => ({ ...prev, title: undefined }));
              }}
            />
          </label>

          <div className="two">
            <label>
              Plan day
              <input
                type="date"
                required
                value={taskValues.date}
                onChange={(e) => {
                  setTaskValues((prev) => ({ ...prev, date: e.target.value }));
                  setTaskErrors((prev) => ({ ...prev, date: undefined }));
                }}
              />
            </label>

            <label>
              Duration (minutes)
              <input
                type="number"
                min={1}
                max={1440}
                required
                value={taskValues.durationMinutes}
                onChange={(e) => {
                  setTaskValues((prev) => ({
                    ...prev,
                    durationMinutes: e.target.value,
                  }));
                  setTaskErrors((prev) => ({
                    ...prev,
                    durationMinutes: undefined,
                  }));
                }}
              />
            </label>
          </div>

          <div className="two">
            <label>
              Earliest start (optional)
              <input
                type="time"
                value={taskValues.earliestStart}
                onChange={(e) => {
                  setTaskValues((prev) => ({
                    ...prev,
                    earliestStart: e.target.value,
                  }));
                  setTaskErrors((prev) => ({
                    ...prev,
                    earliestStart: undefined,
                  }));
                }}
              />
            </label>

            <label>
              Deadline (optional)
              <input
                type="time"
                value={taskValues.deadline}
                onChange={(e) => {
                  setTaskValues((prev) => ({
                    ...prev,
                    deadline: e.target.value,
                  }));
                  setTaskErrors((prev) => ({ ...prev, deadline: undefined }));
                }}
              />
            </label>
          </div>

          <label>
            Priority
            <select
              value={taskValues.priority}
              onChange={(e) =>
                setTaskValues((prev) => ({
                  ...prev,
                  priority: e.target.value as TaskPriority,
                }))
              }
            >
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </label>

          <label className="check">
            Allow splitting across separate time blocks
            <input
              type="checkbox"
              checked={taskValues.allowSplit}
              onChange={(e) =>
                setTaskValues((prev) => ({
                  ...prev,
                  allowSplit: e.target.checked,
                }))
              }
            />
          </label>

          <label>
            Notes (optional)
            <textarea
              value={taskValues.notes}
              placeholder="Context or checklist"
              onChange={(e) =>
                setTaskValues((prev) => ({ ...prev, notes: e.target.value }))
              }
            />
          </label>
        </div>
      )}

      {firstError && (
        <p className="error" role="alert">
          {firstError}
        </p>
      )}

      <menu>
        <button type="submit" className="primary">
          {sheet.mode === 'editInbox'
            ? 'Save details'
            : sheet.mode === 'scheduleInbox'
              ? 'Confirm and schedule'
              : existing
                ? 'Save changes'
                : 'Add item'}
        </button>

        {isEditingSaved && existing && (
          <button
            type="button"
            onClick={async () => {
              const ok = await onDeleteItem(existing.id);
              if (ok) onClose();
            }}
          >
            Delete
          </button>
        )}
      </menu>
    </form>
  );
}

function ConflictSheetBody({
  dateIso,
  items,
  plansByDate,
  onEditItem,
  onOpenRoutine,
}: {
  dateIso: string;
  items: PlannerItem[];
  plansByDate: Record<string, DayPlan[]>;
  onEditItem: (item: PlannerItem) => void;
  onOpenRoutine: () => void;
}) {
  const revisions = plansByDate[dateIso] ?? [];
  const latestPlan =
    revisions.length > 0 ? revisions[revisions.length - 1] : null;
  const itemById = new Map(items.map((i) => [i.id, i]));

  if (!latestPlan || latestPlan.conflicts.length === 0) {
    return <p>No overlaps remain on this schedule.</p>;
  }

  return (
    <div className="stack">
      {latestPlan.conflicts.map((conflict) => {
        const involvedItems = conflict.sourceItemIds
          .map((id) => itemById.get(id))
          .filter((item): item is PlannerItem => Boolean(item));
        const involvesRoutine =
          conflict.kind === 'event_routine_overlap' ||
          conflict.kind === 'routine_routine_overlap' ||
          conflict.kind === 'outside_awake_window';

        return (
          <div key={conflict.id} className="card stack">
            <p>{conflict.message}</p>
            <div className="wrap">
              {involvedItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onEditItem(item)}
                >
                  Edit {item.title}
                </button>
              ))}
              {involvesRoutine && (
                <button type="button" onClick={onOpenRoutine}>
                  Edit daily routine
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function DelaySheetBody({
  dateIso,
  items,
  preferences,
  plansByDate,
  onApplyRecovery,
  onClose,
}: {
  dateIso: string;
  items: PlannerItem[];
  preferences: PlannerPreferences;
  plansByDate: Record<string, DayPlan[]>;
  onApplyRecovery: (
    dateIso: string,
    preview: DelayRecoveryPreview
  ) => Promise<boolean>;
  onClose: () => void;
}) {
  const revisions = plansByDate[dateIso] ?? [];
  const latestPlan =
    revisions.length > 0 ? revisions[revisions.length - 1] : null;

  const [delayMinutesInput, setDelayMinutesInput] = useState('30');
  const [asOfTimeInput, setAsOfTimeInput] = useState(() =>
    formatClockFromDayOffset(
      resolveDefaultDelayBaselineOffset(dateIso, preferences)
    )
  );
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<DelayRecoveryPreview | null>(null);

  if (!latestPlan) {
    return <p>Generate a schedule first before applying delay recovery.</p>;
  }

  const resolveBaselineFromClockInput = (): number | null => {
    const clockMin = parseClockTimeMinutes(asOfTimeInput);
    if (clockMin === null) return null;
    const wakeMin = parseClockTimeMinutes(preferences.wakeTime) ?? 7 * 60;
    const sleepMinRaw = parseClockTimeMinutes(preferences.sleepTime) ?? 23 * 60;
    const isOvernight = sleepMinRaw <= wakeMin;
    if (isOvernight && clockMin <= sleepMinRaw) {
      return MINUTES_PER_DAY + clockMin;
    }
    return clockMin;
  };

  const handlePreview = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = delayMinutesInput.trim();
    if (!/^\d+$/.test(trimmed) || Number(trimmed) <= 0) {
      setError('Enter a positive whole number of minutes.');
      return;
    }
    const baselineOffset = resolveBaselineFromClockInput();
    if (baselineOffset === null) {
      setError('Enter a valid local starting time (HH:MM).');
      return;
    }

    setError(null);
    setPreview(
      previewDelayRecovery({
        plan: latestPlan,
        items,
        preferences,
        delayMinutes: Number(trimmed),
        baselineOffset,
      })
    );
  };

  if (preview) {
    return (
      <div className="stack">
        <p>
          Fixed commitments and recorded outcomes stay in place. New or moved
          flexible work resumes at or after{' '}
          <strong>
            {formatClock12Hour(preview.recoveryContext.cutoffTime)}
            {preview.recoveryContext.cutoffDate !== dateIso
              ? ` (${formatCompactMonthDay(preview.recoveryContext.cutoffDate)})`
              : ''}
          </strong>
          .
        </p>

        {preview.movedBlocks.length === 0 &&
        preview.droppedBlocks.length === 0 ? (
          <div className="card">
            <p className="meta">
              No existing blocks needed to move. Cutoff{' '}
              {formatClock12Hour(preview.recoveryContext.cutoffTime)} will still
              be saved for regeneration.
            </p>
          </div>
        ) : (
          <>
            {preview.movedBlocks.map((move) => (
              <div key={move.oldBlock.id} className="card">
                <strong>{move.title}</strong>
                <p className="meta">
                  {formatClock12Hour(move.oldBlock.startTime)} to{' '}
                  {move.newBlocks
                    .map(
                      (b) =>
                        `${formatClock12Hour(b.startTime)}${
                          b.startDate !== dateIso
                            ? ` (${formatCompactMonthDay(b.startDate)})`
                            : ''
                        }`
                    )
                    .join(', ')}
                </p>
              </div>
            ))}
            {preview.droppedBlocks.map((dropped) => (
              <div key={dropped.id} className="card">
                <strong>{dropped.title}</strong>
                <p className="meta">
                  {formatClock12Hour(dropped.startTime)} to Unscheduled
                </p>
              </div>
            ))}
          </>
        )}

        <div className="wrap">
          <button
            type="button"
            className="primary"
            onClick={async () => {
              const ok = await onApplyRecovery(dateIso, preview);
              if (ok) onClose();
            }}
          >
            Apply changes
          </button>
          <button
            type="button"
            onClick={() => setPreview(null)}
          >
            Back
          </button>
          <button type="button" className="quiet" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handlePreview} noValidate>
      <div className="two">
        <label>
          Delay (minutes)
          <input
            type="number"
            min={1}
            max={480}
            required
            value={delayMinutesInput}
            onChange={(e) => {
              setDelayMinutesInput(e.target.value);
              setError(null);
            }}
          />
        </label>

        <label>
          Starting from (local time)
          <input
            type="time"
            required
            value={asOfTimeInput}
            onChange={(e) => {
              setAsOfTimeInput(e.target.value);
              setError(null);
            }}
          />
        </label>
      </div>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <menu>
        <button type="submit" className="primary">
          Preview changes
        </button>
      </menu>
    </form>
  );
}

function toRoutineFormValues(
  preferences: PlannerPreferences
): PreferencesFormValues {
  return {
    wakeTime: preferences.wakeTime,
    sleepTime: preferences.sleepTime,
    recurringBlocks: preferences.recurringBlocks.map((b) => ({ ...b })),
    breakEveryMinutes: String(preferences.breakPreferences.everyMinutes),
    breakDurationMinutes: String(preferences.breakPreferences.durationMinutes),
    transitionBufferMinutes: String(preferences.transitionBufferMinutes),
  };
}

function RoutineSheetBody({
  preferences,
  onSavePreferences,
  onClose,
}: {
  preferences: PlannerPreferences;
  onSavePreferences: (preferences: PlannerPreferences) => Promise<boolean>;
  onClose: () => void;
}) {
  const [values, setValues] = useState<PreferencesFormValues>(() =>
    toRoutineFormValues(preferences)
  );
  const [errors, setErrors] = useState<PreferencesValidationErrors>({
    recurringBlocks: {},
  });

  const sleepSummary = describeSleepWindow(values.wakeTime, values.sleepTime);

  const updateBlock = (id: string, patch: Partial<RecurringBlock>) => {
    setValues((prev) => ({
      ...prev,
      recurringBlocks: prev.recurringBlocks.map((b) =>
        b.id === id ? { ...b, ...patch } : b
      ),
    }));
    setErrors((prev) => {
      const next = { ...prev.recurringBlocks };
      delete next[id];
      return { ...prev, recurringBlocks: next };
    });
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const validation = validatePreferencesInput(values);
    if (!validation.ok) {
      setErrors(validation.errors);
      return;
    }
    setErrors({ recurringBlocks: {} });
    const ok = await onSavePreferences(validation.value);
    if (ok) onClose();
  };

  const firstBlockError = Object.values(errors.recurringBlocks)[0];
  const firstError =
    errors.wakeTime ??
    errors.sleepTime ??
    errors.breakEveryMinutes ??
    errors.breakDurationMinutes ??
    errors.transitionBufferMinutes ??
    firstBlockError?.title ??
    firstBlockError?.startTime ??
    firstBlockError?.endTime ??
    null;

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate>
      <div className="two">
        <label>
          Wake time
          <input
            type="time"
            required
            value={values.wakeTime}
            onChange={(e) => {
              setValues((prev) => ({ ...prev, wakeTime: e.target.value }));
              setErrors((prev) => ({ ...prev, wakeTime: undefined }));
            }}
          />
        </label>

        <label>
          Sleep time
          <input
            type="time"
            required
            value={values.sleepTime}
            onChange={(e) => {
              setValues((prev) => ({ ...prev, sleepTime: e.target.value }));
              setErrors((prev) => ({ ...prev, sleepTime: undefined }));
            }}
          />
        </label>
      </div>

      <p className="meta">{sleepSummary.label}</p>

      <div className="two">
        <label>
          Focus interval (min)
          <input
            type="number"
            min={15}
            max={360}
            required
            value={values.breakEveryMinutes}
            onChange={(e) => {
              setValues((prev) => ({
                ...prev,
                breakEveryMinutes: e.target.value,
              }));
              setErrors((prev) => ({ ...prev, breakEveryMinutes: undefined }));
            }}
          />
        </label>

        <label>
          Break duration (min)
          <input
            type="number"
            min={0}
            max={120}
            required
            value={values.breakDurationMinutes}
            onChange={(e) => {
              setValues((prev) => ({
                ...prev,
                breakDurationMinutes: e.target.value,
              }));
              setErrors((prev) => ({
                ...prev,
                breakDurationMinutes: undefined,
              }));
            }}
          />
        </label>
      </div>

      <label>
        Transition buffer (minutes)
        <input
          type="number"
          min={0}
          max={120}
          required
          value={values.transitionBufferMinutes}
          onChange={(e) => {
            setValues((prev) => ({
              ...prev,
              transitionBufferMinutes: e.target.value,
            }));
            setErrors((prev) => ({
              ...prev,
              transitionBufferMinutes: undefined,
            }));
          }}
        />
      </label>

      <div className="row">
        <strong>Recurring blocks</strong>
        <button
          type="button"
          onClick={() =>
            setValues((prev) => ({
              ...prev,
              recurringBlocks: [
                ...prev.recurringBlocks,
                {
                  id: createStableId('routine'),
                  title: '',
                  startTime: '15:00',
                  endTime: '15:30',
                  enabled: true,
                },
              ],
            }))
          }
        >
          + Add block
        </button>
      </div>

      {values.recurringBlocks.map((block) => (
        <div key={block.id} className="card stack">
          <div className="row">
            <label className="check">
              Enabled
              <input
                type="checkbox"
                checked={block.enabled}
                onChange={(e) =>
                  updateBlock(block.id, { enabled: e.target.checked })
                }
              />
            </label>
            <button
              type="button"
              className="quiet"
              onClick={() =>
                setValues((prev) => ({
                  ...prev,
                  recurringBlocks: prev.recurringBlocks.filter(
                    (b) => b.id !== block.id
                  ),
                }))
              }
            >
              Remove
            </button>
          </div>

          <label>
            Block title
            <input
              type="text"
              value={block.title}
              placeholder="e.g. Morning routine"
              onChange={(e) => updateBlock(block.id, { title: e.target.value })}
            />
          </label>

          <div className="two">
            <label>
              Start
              <input
                type="time"
                value={block.startTime}
                onChange={(e) =>
                  updateBlock(block.id, { startTime: e.target.value })
                }
              />
            </label>
            <label>
              End
              <input
                type="time"
                value={block.endTime}
                onChange={(e) =>
                  updateBlock(block.id, { endTime: e.target.value })
                }
              />
            </label>
          </div>
        </div>
      ))}

      {firstError && (
        <p className="error" role="alert">
          {firstError}
        </p>
      )}

      <menu>
        <button type="submit" className="primary">
          Save routine
        </button>
      </menu>
    </form>
  );
}

function PasteSheetBody({
  onParsePaste,
}: {
  onParsePaste: (rawText: string) => void;
}) {
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!message.trim()) {
      setError('Paste a message to extract details.');
      return;
    }
    setError(null);
    onParsePaste(message);
  };

  return (
    <form onSubmit={handleSubmit} noValidate>
      <label>
        Message
        <textarea
          required
          value={message}
          placeholder="DBMS quiz · tomorrow 4:00 PM · 40 min"
          onChange={(e) => {
            setMessage(e.target.value);
            setError(null);
          }}
        />
      </label>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <menu>
        <button type="submit" className="primary">
          Extract details
        </button>
      </menu>
    </form>
  );
}
