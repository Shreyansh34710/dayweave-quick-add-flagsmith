import { useState } from 'react';
import { computePlanInputSignature } from '../../planner/scheduler.ts';
import type {
  DayPlan,
  PlannerItem,
  PlannerPreferences,
  ScheduledBlockStatus,
} from '../../planner/types.ts';
import {
  addDays,
  formatIsoLocalDate,
  parseIsoLocalDate,
} from '../today/dateUtils.ts';
import { TimelineList } from '../today/TimelineList.tsx';
import {
  formatClock12Hour,
  formatCompactMonthDay,
  formatHubDateLabel,
  formatHubDayLabel,
  formatHubShortWeekday,
} from '../today/timelineHelpers.ts';

export type ScheduleViewMode = 'Day' | 'Week';

interface ScheduleTabProps {
  today: Date;
  selectedDateIso: string;
  items: PlannerItem[];
  preferences: PlannerPreferences;
  plansByDate: Record<string, DayPlan[]>;
  onSelectDateIso: (dateIso: string) => void;
  onOpenAddItem: (dateIso: string, opener?: HTMLElement | null) => void;
  onOpenEditItem: (item: PlannerItem, opener?: HTMLElement | null) => void;
  onOpenConflicts: (dateIso: string, opener?: HTMLElement | null) => void;
  onOpenDelay: (dateIso: string, opener?: HTMLElement | null) => void;
  onOpenRoutine: (opener?: HTMLElement | null) => void;
  onGeneratePlan: (dateIso: string) => Promise<boolean>;
  onUpdateBlockStatus: (
    dateIso: string,
    blockId: string,
    status: ScheduledBlockStatus
  ) => Promise<boolean>;
}

export function ScheduleTab({
  today,
  selectedDateIso,
  items,
  preferences,
  plansByDate,
  onSelectDateIso,
  onOpenAddItem,
  onOpenEditItem,
  onOpenConflicts,
  onOpenDelay,
  onOpenRoutine,
  onGeneratePlan,
  onUpdateBlockStatus,
}: ScheduleTabProps) {
  const [view, setView] = useState<ScheduleViewMode>('Day');
  const selectedDate = parseIsoLocalDate(selectedDateIso) ?? today;

  const revisions = plansByDate[selectedDateIso] ?? [];
  const latestPlan =
    revisions.length > 0 ? revisions[revisions.length - 1] : null;
  const currentSignature = computePlanInputSignature(
    selectedDateIso,
    items,
    preferences
  );
  const needsRegeneration =
    latestPlan !== null && latestPlan.inputSignature !== currentSignature;

  const dayItems = items.filter((item) => item.date === selectedDateIso);
  const itemById = new Map(dayItems.map((i) => [i.id, i]));

  const weekStart = today;
  const weekDays = Array.from({ length: 7 }, (_, idx) => addDays(weekStart, idx));

  const unplacedBeforeGeneration = !latestPlan
    ? dayItems.filter((item) => item.kind === 'flexible_task')
    : [];

  return (
    <>
      <div className="intro">
        <h1>Schedule</h1>
        <p className="meta">{formatHubDateLabel(selectedDate)}</p>
      </div>

      <div className="row">
        <div className="wrap">
          {(['Day', 'Week'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={view === mode}
              onClick={() => {
                setView(mode);
                if (mode === 'Week') {
                  const inStrip = weekDays.some(
                    (d) => formatIsoLocalDate(d) === selectedDateIso
                  );
                  if (!inStrip) {
                    onSelectDateIso(formatIsoLocalDate(today));
                  }
                }
              }}
            >
              {mode}
            </button>
          ))}
        </div>

        <button
          type="button"
          className="primary"
          onClick={(e) => onOpenAddItem(selectedDateIso, e.currentTarget)}
        >
          + Add item
        </button>
      </div>

      <div className="section">
        {view === 'Week' ? (
          <div className="week">
            {weekDays.map((day) => {
              const iso = formatIsoLocalDate(day);
              return (
                <button
                  key={iso}
                  type="button"
                  aria-pressed={selectedDateIso === iso}
                  onClick={() => onSelectDateIso(iso)}
                >
                  {formatHubShortWeekday(day)}
                  <br />
                  {day.getDate()}
                </button>
              );
            })}
          </div>
        ) : (
          <div className="row">
            <button
              type="button"
              onClick={() =>
                onSelectDateIso(formatIsoLocalDate(addDays(selectedDate, -1)))
              }
            >
              Previous
            </button>
            <strong>{formatHubDayLabel(selectedDateIso, today)}</strong>
            <button
              type="button"
              onClick={() =>
                onSelectDateIso(formatIsoLocalDate(addDays(selectedDate, 1)))
              }
            >
              Next
            </button>
          </div>
        )}

        {needsRegeneration && latestPlan && (
          <div className="change row" role="status">
            <div>
              <strong>Inputs changed</strong>
              <p>
                Schedule is from Revision #{latestPlan.revision}.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void onGeneratePlan(selectedDateIso)}
            >
              Regenerate
            </button>
          </div>
        )}

        {latestPlan && latestPlan.conflicts.length > 0 && (
          <div className="alert" role="status">
            <div className="row">
              <div>
                <strong>
                  ⚠ {latestPlan.conflicts.length}{' '}
                  {latestPlan.conflicts.length === 1 ? 'overlap' : 'overlaps'}
                </strong>
                <p>{latestPlan.conflicts[0].message}</p>
              </div>
              <button
                type="button"
                onClick={(e) => onOpenConflicts(selectedDateIso, e.currentTarget)}
              >
                Review
              </button>
            </div>
          </div>
        )}

        {!latestPlan && dayItems.length > 0 ? (
          <div className="stack">
            <div className="card">
              <p className="meta">
                {dayItems.length}{' '}
                {dayItems.length === 1 ? 'item saved' : 'items saved'} for{' '}
                {formatHubDayLabel(selectedDateIso, today)} — generate a plan to
                place flexible tasks on the timeline.
              </p>
            </div>
            {dayItems.map((item) => (
              <div key={item.id} className="card row">
                <div>
                  <strong>{item.title}</strong>
                  <p className="meta">
                    {item.kind === 'fixed_event'
                      ? `Fixed event · ${formatClock12Hour(item.startTime)}–${formatClock12Hour(item.endTime)}`
                      : `Flexible task · ${item.durationMinutes} min`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={(e) => onOpenEditItem(item, e.currentTarget)}
                >
                  Edit
                </button>
              </div>
            ))}
          </div>
        ) : (
          <TimelineList
            plan={latestPlan}
            items={items}
            editable
            onUpdateBlockStatus={onUpdateBlockStatus}
            onEditItem={(item) => onOpenEditItem(item)}
            onEditRoutine={() => onOpenRoutine()}
          />
        )}
      </div>

      {latestPlan && latestPlan.unscheduled.length > 0 && (
        <section className="section">
          <h2>Unscheduled</h2>
          {latestPlan.unscheduled.map((u) => {
            const task = itemById.get(u.taskId);
            return (
              <div key={u.taskId} className="card row">
                <div>
                  <strong>{u.title}</strong>
                  <p className="meta">
                    {u.durationMinutes} min · {u.reason}
                  </p>
                </div>
                {task && (
                  <button
                    type="button"
                    onClick={(e) => onOpenEditItem(task, e.currentTarget)}
                  >
                    Edit
                  </button>
                )}
              </div>
            );
          })}
        </section>
      )}

      {!latestPlan && unplacedBeforeGeneration.length > 0 && (
        <section className="section">
          <h2>Unscheduled</h2>
          {unplacedBeforeGeneration.map((task) => (
            <div key={task.id} className="card row">
              <div>
                <strong>{task.title}</strong>
                <p className="meta">
                  {task.durationMinutes} min ·{' '}
                  {task.deadline
                    ? `Due ${formatClock12Hour(task.deadline)}`
                    : 'Not yet placed'}
                </p>
              </div>
              <button
                type="button"
                onClick={(e) => onOpenEditItem(task, e.currentTarget)}
              >
                Edit
              </button>
            </div>
          ))}
        </section>
      )}

      <div className="section">
        <div className="wrap">
          <button
            type="button"
            className="primary"
            onClick={() => void onGeneratePlan(selectedDateIso)}
          >
            {latestPlan ? 'Regenerate plan' : 'Generate plan'}
          </button>
          {latestPlan && (
            <button
              type="button"
              onClick={(e) => onOpenDelay(selectedDateIso, e.currentTarget)}
            >
              Running late
            </button>
          )}
        </div>
      </div>

      {revisions.length > 0 && (
        <section className="section">
          <div className="card">
            <details>
              <summary>
                Schedule history ({revisions.length}{' '}
                {revisions.length === 1 ? 'revision' : 'revisions'})
              </summary>
              <div className="stack" style={{ marginTop: '8px' }}>
                {[...revisions].reverse().map((rev) => (
                  <div key={rev.id} className="meta">
                    <strong>Revision #{rev.revision}</strong> ·{' '}
                    {rev.blocks.length} blocks · {rev.unscheduled.length}{' '}
                    unscheduled
                    {rev.recoveryContext
                      ? ` · Delay +${rev.recoveryContext.delayMinutes} min (cutoff ${formatClock12Hour(rev.recoveryContext.cutoffTime)}${
                          rev.recoveryContext.cutoffDate !== rev.date
                            ? ` ${formatCompactMonthDay(rev.recoveryContext.cutoffDate)}`
                            : ''
                        })`
                      : ''}
                  </div>
                ))}
              </div>
            </details>
          </div>
        </section>
      )}
    </>
  );
}
