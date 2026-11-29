import { HubIcon } from '../../app/icons.tsx';
import {
  computePlanInputSignature,
  computeTaskProgressSummary,
  toDayOffsetMinutes,
} from '../../planner/scheduler.ts';
import type {
  DayPlan,
  FlexibleTaskItem,
  PlannerItem,
  PlannerPreferences,
  ScheduledBlockStatus,
} from '../../planner/types.ts';
import { describeSleepWindow } from '../../planner/validation.ts';
import { formatIsoLocalDate } from './dateUtils.ts';
import { TimelineList } from './TimelineList.tsx';
import {
  formatClock12Hour,
  formatCompactMonthDay,
  formatHubDateLabel,
  getGreetingForDate,
  getNowOffsetMinutes,
  getTomorrowCommitmentSummary,
} from './timelineHelpers.ts';

interface TodayTabProps {
  now: Date;
  items: PlannerItem[];
  preferences: PlannerPreferences;
  plansByDate: Record<string, DayPlan[]>;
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

export function TodayTab({
  now,
  items,
  preferences,
  plansByDate,
  onOpenAddItem,
  onOpenEditItem,
  onOpenConflicts,
  onOpenDelay,
  onOpenRoutine,
  onGeneratePlan,
  onUpdateBlockStatus,
}: TodayTabProps) {
  const todayIso = formatIsoLocalDate(now);
  const nowClock = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const nowOffset = getNowOffsetMinutes(todayIso, now);

  const revisions = plansByDate[todayIso] ?? [];
  const latestPlan =
    revisions.length > 0 ? revisions[revisions.length - 1] : null;
  const currentSignature = computePlanInputSignature(todayIso, items, preferences);
  const needsRegeneration =
    latestPlan !== null && latestPlan.inputSignature !== currentSignature;

  const todayItems = items.filter((item) => item.date === todayIso);
  const todayTasks = todayItems.filter(
    (item): item is FlexibleTaskItem => item.kind === 'flexible_task'
  );
  const taskById = new Map(todayTasks.map((t) => [t.id, t]));

  const completedTasksCount = latestPlan
    ? todayTasks.filter((task) => {
        const p = computeTaskProgressSummary(task, latestPlan);
        return p.completedMinutes > 0 && p.plannedMinutes === 0 && p.remainingUnscheduledMinutes === 0;
      }).length
    : 0;

  const openBlocks = (latestPlan?.blocks ?? []).filter(
    (b) => b.kind !== 'break' && b.status === 'planned'
  );

  const blockStart = (b: { startDate: string; startTime: string }) =>
    toDayOffsetMinutes(todayIso, b.startDate, b.startTime);
  const blockEnd = (b: { endDate: string; endTime: string }) =>
    toDayOffsetMinutes(todayIso, b.endDate, b.endTime);

  const nextBlock =
    openBlocks
      .filter((b) => blockStart(b) > nowOffset)
      .sort((a, b) => blockStart(a) - blockStart(b))[0] ?? null;

  const activeFixedOrRoutine =
    openBlocks.find(
      (b) =>
        (b.kind === 'fixed_event' || b.kind === 'routine') &&
        blockStart(b) <= nowOffset &&
        blockEnd(b) > nowOffset
    ) ?? null;

  const activeOrElapsedTask =
    openBlocks.find(
      (b) =>
        b.kind === 'task' &&
        blockStart(b) <= nowOffset &&
        blockEnd(b) > nowOffset
    ) ??
    openBlocks.find(
      (b) => b.kind === 'task' && blockEnd(b) <= nowOffset
    ) ??
    null;

  const sleepSummary = describeSleepWindow(
    preferences.wakeTime,
    preferences.sleepTime
  );
  const tomorrowSummary = getTomorrowCommitmentSummary(items, plansByDate, now);

  const movedOrDroppedCount = latestPlan
    ? latestPlan.rescheduledBlocks.length
    : 0;

  return (
    <>
      <div className="intro">
        <div className="kicker">
          {formatHubDateLabel(now)} · {formatClock12Hour(nowClock)}
        </div>
        <h1>{getGreetingForDate(now)}</h1>
        <div className="next">
          <HubIcon name="clock" />
          {nextBlock ? (
            <span>
              Next at {formatClock12Hour(nextBlock.startTime)} ·{' '}
              <strong>{nextBlock.title}</strong>
            </span>
          ) : (
            <span>No upcoming commitments</span>
          )}
        </div>
      </div>

      {needsRegeneration && latestPlan && (
        <div className="change row top-alert" role="status">
          <div>
            <strong>Plan needs refresh</strong>
            <p>
              Inputs changed since Revision #{latestPlan.revision}.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void onGeneratePlan(todayIso)}
          >
            Regenerate
          </button>
        </div>
      )}

      {latestPlan?.recoveryContext && (
        <div className="change top-alert" role="status">
          <strong>Plan changed</strong>
          <p>
            Delay +{latestPlan.recoveryContext.delayMinutes} min from{' '}
            {formatClock12Hour(latestPlan.recoveryContext.asOfTime)} · new flexible
            work starts at or after{' '}
            {formatClock12Hour(latestPlan.recoveryContext.cutoffTime)}
            {latestPlan.recoveryContext.cutoffDate !== todayIso
              ? ` (${formatCompactMonthDay(latestPlan.recoveryContext.cutoffDate)})`
              : ''}
            {movedOrDroppedCount > 0
              ? ` · ${movedOrDroppedCount} ${movedOrDroppedCount === 1 ? 'block' : 'blocks'} rescheduled`
              : ''}
            .
          </p>
        </div>
      )}

      {latestPlan && latestPlan.conflicts.length > 0 && (
        <div className="alert top-alert" role="status">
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
              onClick={(e) => onOpenConflicts(todayIso, e.currentTarget)}
            >
              Review
            </button>
          </div>
        </div>
      )}

      {!latestPlan && todayItems.length === 0 ? (
        <div className="empty stack">
          <h2>Make a plan for today</h2>
          <p>Add a fixed event or a flexible task to get started.</p>
          <div className="wrap">
            <button
              type="button"
              className="primary"
              onClick={(e) => onOpenAddItem(todayIso, e.currentTarget)}
            >
              + Add item
            </button>
            <button
              type="button"
              onClick={() => void onGeneratePlan(todayIso)}
            >
              Generate plan
            </button>
          </div>
        </div>
      ) : !latestPlan ? (
        <div className="now">
          <span className="kicker">Ready to schedule</span>
          <h2>{todayItems.length} {todayItems.length === 1 ? 'item' : 'items'} saved</h2>
          <p>Generate today’s schedule around your routines and buffers.</p>
          <div className="wrap">
            <button
              type="button"
              className="primary"
              onClick={() => void onGeneratePlan(todayIso)}
            >
              Generate plan
            </button>
            <button
              type="button"
              className="quiet"
              onClick={(e) => onOpenAddItem(todayIso, e.currentTarget)}
            >
              + Add item
            </button>
          </div>
        </div>
      ) : (
        <div className="now">
          <span className="kicker">Now</span>
          <h2>
            {activeFixedOrRoutine?.title ??
              activeOrElapsedTask?.title ??
              'Open time'}
          </h2>
          <p>
            {activeFixedOrRoutine
              ? `${Math.max(0, blockEnd(activeFixedOrRoutine) - nowOffset)} minutes left in this commitment`
              : activeOrElapsedTask
                ? blockEnd(activeOrElapsedTask) > nowOffset
                  ? `${blockEnd(activeOrElapsedTask) - nowOffset} minutes remaining`
                  : 'Time window passed · outcome pending'
                : nextBlock
                  ? `Next item in ${Math.max(0, blockStart(nextBlock) - nowOffset)} minutes`
                  : 'You have no more scheduled items.'}
          </p>
          <div className="wrap">
            {activeOrElapsedTask && !activeFixedOrRoutine ? (
              <>
                <button
                  type="button"
                  className="primary"
                  onClick={() =>
                    void onUpdateBlockStatus(
                      todayIso,
                      activeOrElapsedTask.id,
                      'completed'
                    )
                  }
                >
                  Complete
                </button>
                <button
                  type="button"
                  className="quiet"
                  onClick={() =>
                    void onUpdateBlockStatus(
                      todayIso,
                      activeOrElapsedTask.id,
                      'skipped'
                    )
                  }
                >
                  Skip
                </button>
                <button
                  type="button"
                  className="quiet"
                  onClick={(e) => onOpenDelay(todayIso, e.currentTarget)}
                >
                  Delay
                </button>
                <button
                  type="button"
                  className="quiet"
                  onClick={() => void onGeneratePlan(todayIso)}
                >
                  Regenerate
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="primary"
                  onClick={() => void onGeneratePlan(todayIso)}
                >
                  Regenerate plan
                </button>
                <button
                  type="button"
                  className="quiet"
                  onClick={(e) => onOpenDelay(todayIso, e.currentTarget)}
                >
                  Running late
                </button>
              </>
            )}
          </div>
        </div>
      )}

      <div className="section">
        <div className="row">
          <h2>Today’s timeline</h2>
          <div className="wrap">
            {latestPlan && (
              <button
                type="button"
                className="quiet"
                onClick={(e) => onOpenDelay(todayIso, e.currentTarget)}
              >
                Running late
              </button>
            )}
            <button
              type="button"
              onClick={(e) => onOpenAddItem(todayIso, e.currentTarget)}
            >
              + Add item
            </button>
          </div>
        </div>

        {todayTasks.length > 0 && (
          <>
            <p className="meta">
              {completedTasksCount} of {todayTasks.length} planned{' '}
              {todayTasks.length === 1 ? 'task' : 'tasks'} complete
            </p>
            <div className="meter" aria-hidden="true">
              <span
                style={{
                  width: `${(100 * completedTasksCount) / todayTasks.length}%`,
                }}
              />
            </div>
          </>
        )}

        <TimelineList
          plan={latestPlan}
          items={items}
          onUpdateBlockStatus={onUpdateBlockStatus}
          onEditItem={(item) => onOpenEditItem(item)}
          onEditRoutine={() => onOpenRoutine()}
        />
      </div>

      {latestPlan && latestPlan.unscheduled.length > 0 && (
        <section className="section">
          <h2>Unscheduled</h2>
          {latestPlan.unscheduled.map((u) => {
            const task = taskById.get(u.taskId);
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

      <section className="section">
        <h2>Rest and tomorrow</h2>
        <div className="two">
          <div className="card">
            <span className="meta">Bedtime</span>
            <p>
              <strong>
                {formatClock12Hour(preferences.sleepTime)}
                {sleepSummary.isOvernight ? ' (next day)' : ''}
              </strong>
            </p>
          </div>
          <div className="card">
            <span className="meta">Wake-up</span>
            <p>
              <strong>{formatClock12Hour(preferences.wakeTime)}</strong>
            </p>
          </div>
        </div>
        <p className="meta">
          {tomorrowSummary ?? 'No commitments saved for tomorrow yet.'}
        </p>
      </section>
    </>
  );
}
