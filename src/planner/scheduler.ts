import {
  addDays,
  formatIsoLocalDate,
  parseIsoLocalDate,
} from '../features/today/dateUtils.ts';
import { createStableId } from './defaults.ts';
import type {
  DayPlan,
  DelayRecoveryPreview,
  FixedEventItem,
  FlexibleTaskItem,
  PlannerItem,
  PlannerPreferences,
  RecoveryBlockMove,
  ScheduleConflict,
  ScheduledBlock,
  ScheduledBlockStatus,
  TaskPriority,
  TaskProgressSummary,
  UnscheduledTask,
} from './types.ts';
import { parseClockTimeMinutes } from './validation.ts';

const MINUTES_PER_DAY = 24 * 60;

interface MinuteInterval {
  start: number;
  end: number;
}

interface CommitmentEntry {
  blockId: string;
  kind: 'fixed_event' | 'routine';
  title: string;
  start: number; // offset minutes from selected date 00:00
  end: number;
  sourceItemId: string | null;
  sourceRoutineId: string | null;
  outsideAwakeWindow: boolean;
  status: ScheduledBlockStatus;
}

interface PlannedInterval {
  kind: 'task' | 'break';
  start: number;
  end: number;
  taskId: string | null;
  title: string;
  partIndex?: number;
  partCount?: number;
  status: ScheduledBlockStatus;
  existingBlockId?: string;
}

const PRIORITY_RANK: Record<TaskPriority, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

export function formatClockFromDayOffset(offsetMinutes: number): string {
  const normalized =
    ((offsetMinutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const hours = String(Math.floor(normalized / 60)).padStart(2, '0');
  const minutes = String(normalized % 60).padStart(2, '0');
  return `${hours}:${minutes}`;
}

export function toDatedClock(
  baseDateIso: string,
  nextDateIso: string,
  offsetMinutes: number
): { date: string; time: string } {
  const dayShift = Math.floor(offsetMinutes / MINUTES_PER_DAY);
  if (dayShift === 0) {
    return {
      date: baseDateIso,
      time: formatClockFromDayOffset(offsetMinutes),
    };
  }
  if (dayShift === 1) {
    return {
      date: nextDateIso,
      time: formatClockFromDayOffset(offsetMinutes - MINUTES_PER_DAY),
    };
  }
  const parsed = parseIsoLocalDate(baseDateIso);
  const shiftedDate = parsed ? formatIsoLocalDate(addDays(parsed, dayShift)) : nextDateIso;
  return {
    date: shiftedDate,
    time: formatClockFromDayOffset(offsetMinutes),
  };
}

export function toDayOffsetMinutes(
  baseDateIso: string,
  targetDateIso: string,
  clockTime: string
): number {
  const baseDate = parseIsoLocalDate(baseDateIso);
  const targetDate = parseIsoLocalDate(targetDateIso);
  const clockMin = parseClockTimeMinutes(clockTime) ?? 0;

  if (!baseDate || !targetDate) {
    return clockMin;
  }

  const baseUtc = Date.UTC(
    baseDate.getFullYear(),
    baseDate.getMonth(),
    baseDate.getDate()
  );
  const targetUtc = Date.UTC(
    targetDate.getFullYear(),
    targetDate.getMonth(),
    targetDate.getDate()
  );
  const dayDiff = Math.round((targetUtc - baseUtc) / 86_400_000);
  return dayDiff * MINUTES_PER_DAY + clockMin;
}

export function computeBlockDurationMinutes(
  block: Pick<ScheduledBlock, 'startDate' | 'startTime' | 'endDate' | 'endTime'>
): number {
  const start = toDayOffsetMinutes(
    block.startDate,
    block.startDate,
    block.startTime
  );
  const end = toDayOffsetMinutes(
    block.startDate,
    block.endDate,
    block.endTime
  );
  return Math.max(0, end - start);
}

export function computeTaskProgressSummary(
  task: FlexibleTaskItem,
  plan: DayPlan | null
): TaskProgressSummary {
  if (!plan) {
    return {
      taskId: task.id,
      totalMinutes: task.durationMinutes,
      completedMinutes: 0,
      skippedMinutes: 0,
      plannedMinutes: 0,
      remainingUnscheduledMinutes: task.durationMinutes,
    };
  }

  let completedMinutes = 0;
  let skippedMinutes = 0;
  let plannedMinutes = 0;

  for (const block of plan.blocks) {
    if (block.kind !== 'task' || block.sourceItemId !== task.id) continue;
    const duration = computeBlockDurationMinutes(block);
    if (block.status === 'completed') {
      completedMinutes += duration;
    } else if (block.status === 'skipped') {
      skippedMinutes += duration;
    } else if (block.status === 'planned') {
      plannedMinutes += duration;
    }
  }

  const accounted = completedMinutes + skippedMinutes + plannedMinutes;
  const remainingUnscheduledMinutes = Math.max(
    0,
    task.durationMinutes - accounted
  );

  return {
    taskId: task.id,
    totalMinutes: task.durationMinutes,
    completedMinutes,
    skippedMinutes,
    plannedMinutes,
    remainingUnscheduledMinutes,
  };
}

function mergeIntervals(intervals: MinuteInterval[]): MinuteInterval[] {
  const valid = intervals
    .filter((interval) => interval.end > interval.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);

  if (valid.length === 0) return [];

  const merged: MinuteInterval[] = [{ ...valid[0] }];
  for (let i = 1; i < valid.length; i += 1) {
    const current = valid[i];
    const last = merged[merged.length - 1];
    if (current.start <= last.end) {
      last.end = Math.max(last.end, current.end);
    } else {
      merged.push({ ...current });
    }
  }
  return merged;
}

function subtractIntervals(
  windowStart: number,
  windowEnd: number,
  occupiedUnion: MinuteInterval[]
): MinuteInterval[] {
  if (windowEnd <= windowStart) return [];

  const gaps: MinuteInterval[] = [];
  let cursor = windowStart;

  for (const occ of occupiedUnion) {
    if (occ.end <= cursor) continue;
    if (occ.start >= windowEnd) break;
    if (occ.start > cursor) {
      gaps.push({ start: cursor, end: Math.min(occ.start, windowEnd) });
    }
    cursor = Math.max(cursor, occ.end);
    if (cursor >= windowEnd) break;
  }

  if (cursor < windowEnd) {
    gaps.push({ start: cursor, end: windowEnd });
  }

  return gaps;
}

function compareTasksForScheduling(
  a: FlexibleTaskItem,
  b: FlexibleTaskItem
): number {
  const aDeadline =
    a.deadline !== null ? parseClockTimeMinutes(a.deadline) : null;
  const bDeadline =
    b.deadline !== null ? parseClockTimeMinutes(b.deadline) : null;

  if (aDeadline !== null && bDeadline === null) return -1;
  if (aDeadline === null && bDeadline !== null) return 1;
  if (aDeadline !== null && bDeadline !== null && aDeadline !== bDeadline) {
    return aDeadline - bDeadline;
  }

  const priorityDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
  if (priorityDiff !== 0) return priorityDiff;

  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

function describeRange(
  baseDateIso: string,
  nextDateIso: string,
  start: number,
  end: number
): string {
  const s = toDatedClock(baseDateIso, nextDateIso, start);
  const e = toDatedClock(baseDateIso, nextDateIso, end);
  if (s.date === baseDateIso && e.date === baseDateIso) {
    return `${s.time} – ${e.time}`;
  }
  if (s.date === e.date) {
    return `${s.date} ${s.time} – ${e.time}`;
  }
  return `${s.date} ${s.time} – ${e.date} ${e.time}`;
}

/**
 * Computes a deterministic signature of all inputs that affect the plan for `dateIso`.
 */
export function computePlanInputSignature(
  dateIso: string,
  items: PlannerItem[],
  preferences: PlannerPreferences
): string {
  const parsedDate = parseIsoLocalDate(dateIso);
  const nextDateIso = parsedDate ? formatIsoLocalDate(addDays(parsedDate, 1)) : '';
  const wakeMin = parseClockTimeMinutes(preferences.wakeTime) ?? 0;
  const sleepMin = parseClockTimeMinutes(preferences.sleepTime) ?? 0;
  const isOvernight = sleepMin <= wakeMin;

  const relevantItems = items
    .filter((item) => {
      if (item.date === dateIso) return true;
      if (isOvernight && item.date === nextDateIso && item.kind === 'fixed_event') {
        const startMin = parseClockTimeMinutes(item.startTime);
        return startMin !== null && startMin < sleepMin;
      }
      return false;
    })
    .map((item) => {
      if (item.kind === 'fixed_event') {
        return {
          id: item.id,
          kind: item.kind,
          title: item.title,
          date: item.date,
          startTime: item.startTime,
          endTime: item.endTime,
        };
      }
      return {
        id: item.id,
        kind: item.kind,
        title: item.title,
        date: item.date,
        durationMinutes: item.durationMinutes,
        earliestStart: item.earliestStart,
        deadline: item.deadline,
        priority: item.priority,
        allowSplit: item.allowSplit,
      };
    })
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  return JSON.stringify({
    date: dateIso,
    preferences: {
      wakeTime: preferences.wakeTime,
      sleepTime: preferences.sleepTime,
      recurringBlocks: preferences.recurringBlocks,
      breakPreferences: preferences.breakPreferences,
      transitionBufferMinutes: preferences.transitionBufferMinutes,
    },
    items: relevantItems,
  });
}

/**
 * Computes a fingerprint for a specific DayPlan revision + its block statuses + current inputs.
 * Used to invalidate a recovery preview whenever anything changes before Apply.
 */
export function computePlanFingerprint(
  plan: DayPlan,
  items: PlannerItem[],
  preferences: PlannerPreferences
): string {
  const statusList = plan.blocks.map((b) => `${b.id}:${b.status}`);
  return JSON.stringify({
    planId: plan.id,
    revision: plan.revision,
    statuses: statusList,
    inputSignature: computePlanInputSignature(plan.date, items, preferences),
  });
}

interface CoreScheduleContext {
  dateIso: string;
  nextDateIso: string;
  awakeStart: number;
  awakeEnd: number;
  isOvernight: boolean;
  commitments: CommitmentEntry[];
  conflicts: ScheduleConflict[];
  blocks: ScheduledBlock[];
  unscheduled: UnscheduledTask[];
  earliestResumeOffset: number | null;
}

function buildCoreSchedule(options: {
  dateIso: string;
  items: PlannerItem[];
  preferences: PlannerPreferences;
  idFactory: (prefix: string) => string;
  lockedFixedStatuses?: Map<string, ScheduledBlockStatus>;
  lockedTaskAndBreakBlocks?: ScheduledBlock[];
  minTaskStartOffset?: number;
}): CoreScheduleContext {
  const {
    dateIso,
    items,
    preferences,
    idFactory,
    lockedFixedStatuses = new Map(),
    lockedTaskAndBreakBlocks = [],
    minTaskStartOffset,
  } = options;

  const parsedDate = parseIsoLocalDate(dateIso);
  if (!parsedDate) {
    throw new Error(`Invalid planning date: ${dateIso}`);
  }
  const nextDateIso = formatIsoLocalDate(addDays(parsedDate, 1));

  const wakeMin = parseClockTimeMinutes(preferences.wakeTime) ?? 7 * 60;
  const sleepMinRaw = parseClockTimeMinutes(preferences.sleepTime) ?? 23 * 60;
  const isOvernight = sleepMinRaw <= wakeMin;
  const awakeStart = wakeMin;
  const awakeEnd = isOvernight ? MINUTES_PER_DAY + sleepMinRaw : sleepMinRaw;
  const effectiveFloor = Math.max(awakeStart, minTaskStartOffset ?? awakeStart);

  const bufferMin = preferences.transitionBufferMinutes;
  const breakEveryMin = preferences.breakPreferences.everyMinutes;
  const breakDurMin = preferences.breakPreferences.durationMinutes;

  const commitments: CommitmentEntry[] = [];

  // 1. Same-date fixed events
  const sameDayEvents = items.filter(
    (item): item is FixedEventItem =>
      item.kind === 'fixed_event' && item.date === dateIso
  );
  for (const ev of sameDayEvents) {
    const s = parseClockTimeMinutes(ev.startTime);
    const e = parseClockTimeMinutes(ev.endTime);
    if (s === null || e === null || e <= s) continue;
    commitments.push({
      blockId: idFactory('blk'),
      kind: 'fixed_event',
      title: ev.title,
      start: s,
      end: e,
      sourceItemId: ev.id,
      sourceRoutineId: null,
      outsideAwakeWindow: s < awakeStart || e > awakeEnd,
      status: lockedFixedStatuses.get(ev.id) ?? 'planned',
    });
  }

  // 2. Enabled recurring blocks (partitioned cleanly for overnight windows)
  const enabledRoutines = preferences.recurringBlocks.filter((b) => b.enabled);
  for (const routine of enabledRoutines) {
    const sRaw = parseClockTimeMinutes(routine.startTime);
    const eRaw = parseClockTimeMinutes(routine.endTime);
    if (sRaw === null || eRaw === null || eRaw <= sRaw) continue;

    if (isOvernight && sRaw < sleepMinRaw) {
      const s = MINUTES_PER_DAY + sRaw;
      const e = MINUTES_PER_DAY + eRaw;
      if (s < awakeEnd && e > awakeStart) {
        commitments.push({
          blockId: idFactory('blk'),
          kind: 'routine',
          title: routine.title,
          start: s,
          end: e,
          sourceItemId: null,
          sourceRoutineId: routine.id,
          outsideAwakeWindow: s < awakeStart || e > awakeEnd,
          status: 'planned',
        });
      }
    } else {
      commitments.push({
        blockId: idFactory('blk'),
        kind: 'routine',
        title: routine.title,
        start: sRaw,
        end: eRaw,
        sourceItemId: null,
        sourceRoutineId: routine.id,
        outsideAwakeWindow: sRaw < awakeStart || eRaw > awakeEnd,
        status: 'planned',
      });
    }
  }

  // 3. Next-date fixed events intersecting overnight awake window
  if (isOvernight) {
    const nextDayEvents = items.filter(
      (item): item is FixedEventItem =>
        item.kind === 'fixed_event' && item.date === nextDateIso
    );
    for (const ev of nextDayEvents) {
      const sRaw = parseClockTimeMinutes(ev.startTime);
      const eRaw = parseClockTimeMinutes(ev.endTime);
      if (sRaw === null || eRaw === null || eRaw <= sRaw) continue;
      const s = MINUTES_PER_DAY + sRaw;
      const e = MINUTES_PER_DAY + eRaw;
      if (s < awakeEnd && e > awakeStart) {
        commitments.push({
          blockId: idFactory('blk'),
          kind: 'fixed_event',
          title: ev.title,
          start: s,
          end: e,
          sourceItemId: ev.id,
          sourceRoutineId: null,
          outsideAwakeWindow: s < awakeStart || e > awakeEnd,
          status: lockedFixedStatuses.get(ev.id) ?? 'planned',
        });
      }
    }
  }

  commitments.sort((a, b) => a.start - b.start || a.end - b.end);

  // 4. Detect conflicts
  const conflicts: ScheduleConflict[] = [];

  for (const c of commitments) {
    if (!c.outsideAwakeWindow) continue;
    const startClock = toDatedClock(dateIso, nextDateIso, c.start);
    const endClock = toDatedClock(dateIso, nextDateIso, c.end);
    const label = c.kind === 'fixed_event' ? 'Fixed event' : 'Routine';
    const range = describeRange(dateIso, nextDateIso, c.start, c.end);
    const reason =
      c.end <= awakeStart || c.start < awakeStart
        ? `starts before wake time (${preferences.wakeTime})`
        : `extends past sleep time (${preferences.sleepTime}${isOvernight ? ' next day' : ''})`;

    conflicts.push({
      id: idFactory('cnf'),
      kind: 'outside_awake_window',
      message: `${label} "${c.title}" (${range}) ${reason}.`,
      blockIds: [c.blockId],
      sourceItemIds: c.sourceItemId ? [c.sourceItemId] : [],
      startDate: startClock.date,
      startTime: startClock.time,
      endDate: endClock.date,
      endTime: endClock.time,
    });
  }

  for (let i = 0; i < commitments.length; i += 1) {
    for (let j = i + 1; j < commitments.length; j += 1) {
      const a = commitments[i];
      const b = commitments[j];
      if (b.start >= a.end) break;

      const overlapStart = Math.max(a.start, b.start);
      const overlapEnd = Math.min(a.end, b.end);
      if (overlapEnd <= overlapStart) continue;

      const overlapStartClock = toDatedClock(dateIso, nextDateIso, overlapStart);
      const overlapEndClock = toDatedClock(dateIso, nextDateIso, overlapEnd);
      const overlapRange = describeRange(
        dateIso,
        nextDateIso,
        overlapStart,
        overlapEnd
      );

      let kind: ScheduleConflict['kind'];
      if (a.kind === 'fixed_event' && b.kind === 'fixed_event') {
        kind = 'event_event_overlap';
      } else if (a.kind === 'routine' && b.kind === 'routine') {
        kind = 'routine_routine_overlap';
      } else {
        kind = 'event_routine_overlap';
      }

      const itemIds: string[] = [];
      if (a.sourceItemId) itemIds.push(a.sourceItemId);
      if (b.sourceItemId) itemIds.push(b.sourceItemId);

      const aLabel = a.kind === 'fixed_event' ? 'Fixed event' : 'Routine';
      const bLabel = b.kind === 'fixed_event' ? 'fixed event' : 'routine';

      conflicts.push({
        id: idFactory('cnf'),
        kind,
        message: `${aLabel} "${a.title}" overlaps ${bLabel} "${b.title}" (${overlapRange}).`,
        blockIds: [a.blockId, b.blockId],
        sourceItemIds: itemIds,
        startDate: overlapStartClock.date,
        startTime: overlapStartClock.time,
        endDate: overlapEndClock.date,
        endTime: overlapEndClock.time,
      });
    }
  }

  // 5. Subtract union of occupied commitment intervals inside awake window
  const clippedOccupied = commitments
    .map((c) => ({
      start: Math.max(c.start, awakeStart),
      end: Math.min(c.end, awakeEnd),
    }))
    .filter((interval) => interval.end > interval.start);

  const commitmentUnion = mergeIntervals(clippedOccupied);
  const baseGaps = subtractIntervals(awakeStart, awakeEnd, commitmentUnion);

  const hasCommitmentEndingAt = (minute: number): boolean =>
    commitmentUnion.some((c) => c.end === minute);
  const hasCommitmentStartingAt = (minute: number): boolean =>
    commitmentUnion.some((c) => c.start === minute);

  const initialEligibleGaps = baseGaps
    .map((gap) => {
      const startPad = hasCommitmentEndingAt(gap.start) ? bufferMin : 0;
      const endPad = hasCommitmentStartingAt(gap.end) ? bufferMin : 0;
      return {
        start: Math.max(gap.start + startPad, effectiveFloor),
        end: gap.end - endPad,
      };
    })
    .filter((gap) => gap.end > gap.start);

  // Convert locked task/break blocks into PlannedInterval entries & count locked minutes per taskId
  const lockedMinutesByTaskId = new Map<string, number>();
  const scheduledTaskAndBreakIntervals: PlannedInterval[] = [];

  for (const locked of lockedTaskAndBreakBlocks) {
    if (locked.kind !== 'task' && locked.kind !== 'break') continue;
    const s = toDayOffsetMinutes(dateIso, locked.startDate, locked.startTime);
    const e = toDayOffsetMinutes(dateIso, locked.endDate, locked.endTime);
    if (e <= s) continue;

    if (locked.kind === 'task' && locked.sourceItemId) {
      lockedMinutesByTaskId.set(
        locked.sourceItemId,
        (lockedMinutesByTaskId.get(locked.sourceItemId) ?? 0) + (e - s)
      );
    }

    scheduledTaskAndBreakIntervals.push({
      kind: locked.kind,
      start: s,
      end: e,
      taskId: locked.sourceItemId,
      title: locked.title,
      partIndex: locked.partIndex,
      partCount: locked.partCount,
      status: locked.status,
      existingBlockId: locked.id,
    });
  }

  const getRemainingTaskGaps = (
    occupiedTaskAndBreak: MinuteInterval[]
  ): MinuteInterval[] => {
    const result: MinuteInterval[] = [];
    for (const gap of initialEligibleGaps) {
      const subGaps = subtractIntervals(gap.start, gap.end, occupiedTaskAndBreak);
      result.push(...subGaps);
    }
    return result;
  };

  const buildReservedForTasks = (
    placed: PlannedInterval[]
  ): MinuteInterval[] => {
    const reserved: MinuteInterval[] = [];
    const sorted = [...placed].sort((a, b) => a.start - b.start);

    for (let i = 0; i < sorted.length; i += 1) {
      const entry = sorted[i];
      if (entry.kind === 'task') {
        const nextEntry = sorted[i + 1];
        const followedImmediatelyByBreak =
          nextEntry !== undefined &&
          nextEntry.kind === 'break' &&
          nextEntry.start === entry.end;

        const startWithBuffer = Math.max(awakeStart, entry.start - bufferMin);
        const endWithBuffer = followedImmediatelyByBreak
          ? entry.end
          : Math.min(awakeEnd, entry.end + bufferMin);
        reserved.push({ start: startWithBuffer, end: endWithBuffer });
      } else {
        const breakSpan = Math.max(entry.end - entry.start, bufferMin);
        reserved.push({
          start: entry.start,
          end: Math.min(awakeEnd, entry.start + breakSpan),
        });
      }
    }
    return mergeIntervals(reserved);
  };

  const canPlaceBreakAt = (bStart: number, bEnd: number): boolean => {
    if (bEnd > awakeEnd || bStart < effectiveFloor) return false;
    if (commitmentUnion.some((c) => bStart < c.end && bEnd > c.start)) {
      return false;
    }
    return !scheduledTaskAndBreakIntervals.some(
      (p) => bStart < p.end && bEnd > p.start
    );
  };

  // Compute earliest time flexible work can resume given commitments + locked blocks
  const initialReserved = buildReservedForTasks(scheduledTaskAndBreakIntervals);
  const initialOpenForResume = getRemainingTaskGaps(initialReserved);
  const earliestResumeOffset =
    initialOpenForResume.length > 0 ? initialOpenForResume[0].start : null;

  const unscheduled: UnscheduledTask[] = [];

  // 6. Sort and schedule flexible tasks for remaining unrecorded minutes
  const tasks = items
    .filter(
      (item): item is FlexibleTaskItem =>
        item.kind === 'flexible_task' && item.date === dateIso
    )
    .sort(compareTasksForScheduling);

  for (const task of tasks) {
    const lockedDuration = lockedMinutesByTaskId.get(task.id) ?? 0;
    const remainingDuration = Math.max(0, task.durationMinutes - lockedDuration);
    if (remainingDuration === 0) {
      continue;
    }

    const earliestMin =
      task.earliestStart !== null
        ? parseClockTimeMinutes(task.earliestStart) ?? 0
        : 0;
    const deadlineMin =
      task.deadline !== null
        ? parseClockTimeMinutes(task.deadline) ?? awakeEnd
        : awakeEnd;

    const taskWindowStart = Math.max(effectiveFloor, earliestMin);
    const taskWindowEnd = Math.min(awakeEnd, deadlineMin);

    if (taskWindowStart >= taskWindowEnd) {
      let reasonCode: UnscheduledTask['reasonCode'] = 'missed_deadline';
      let reason: string;

      if (task.deadline !== null && deadlineMin <= awakeStart) {
        reasonCode = 'outside_awake_window';
        reason = `Deadline (${task.deadline}) falls before your wake time (${preferences.wakeTime}).`;
      } else if (task.deadline !== null && deadlineMin <= effectiveFloor) {
        reasonCode = 'missed_deadline';
        const resumeClock = toDatedClock(dateIso, nextDateIso, effectiveFloor);
        reason = `Deadline (${task.deadline}) passed before work could resume at ${resumeClock.time}.`;
      } else if (task.earliestStart !== null && earliestMin >= awakeEnd) {
        reasonCode = 'outside_awake_window';
        reason = `Earliest start (${task.earliestStart}) falls after your sleep window (${preferences.sleepTime}).`;
      } else {
        reason = 'Task constraints leave no time within the remaining awake window.';
      }

      unscheduled.push({
        taskId: task.id,
        title: task.title,
        durationMinutes: remainingDuration,
        priority: task.priority,
        allowSplit: task.allowSplit,
        earliestStart: task.earliestStart,
        deadline: task.deadline,
        reasonCode,
        reason,
      });
      continue;
    }

    const reservedIntervals = buildReservedForTasks(
      scheduledTaskAndBreakIntervals
    );
    const openGaps = getRemainingTaskGaps(reservedIntervals);

    const windowGaps = openGaps
      .map((g) => ({
        start: Math.max(g.start, taskWindowStart),
        end: Math.min(g.end, taskWindowEnd),
      }))
      .filter((g) => g.end > g.start);

    if (!task.allowSplit) {
      const targetGap = windowGaps.find(
        (g) => g.end - g.start >= remainingDuration
      );

      if (targetGap) {
        const blockStart = targetGap.start;
        const blockEnd = blockStart + remainingDuration;
        scheduledTaskAndBreakIntervals.push({
          kind: 'task',
          start: blockStart,
          end: blockEnd,
          taskId: task.id,
          title: task.title,
          status: 'planned',
        });

        if (breakDurMin > 0 && remainingDuration >= breakEveryMin) {
          const bStart = blockEnd;
          const bEnd = bStart + breakDurMin;
          if (bEnd <= targetGap.end && canPlaceBreakAt(bStart, bEnd)) {
            scheduledTaskAndBreakIntervals.push({
              kind: 'break',
              start: bStart,
              end: bEnd,
              taskId: null,
              title: 'Scheduled break',
              status: 'planned',
            });
          }
        }
        continue;
      }

      const totalOpenInWindow = windowGaps.reduce(
        (sum, g) => sum + (g.end - g.start),
        0
      );
      const maxGapInWindow = windowGaps.reduce(
        (max, g) => Math.max(max, g.end - g.start),
        0
      );

      let reasonCode: UnscheduledTask['reasonCode'];
      let reason: string;

      if (totalOpenInWindow >= remainingDuration) {
        reasonCode = 'no_continuous_gap';
        reason = `No continuous ${remainingDuration}-minute gap available (largest open gap is ${maxGapInWindow} min; splitting is off).`;
      } else if (task.deadline !== null) {
        const fullDayOpenGaps = openGaps
          .map((g) => ({
            start: Math.max(g.start, taskWindowStart),
            end: g.end,
          }))
          .filter((g) => g.end > g.start);
        const wouldFitWithoutDeadline = fullDayOpenGaps.some(
          (g) => g.end - g.start >= remainingDuration
        );
        if (wouldFitWithoutDeadline) {
          reasonCode = 'missed_deadline';
          reason = `Could not fit a continuous ${remainingDuration}-minute block before the ${task.deadline} deadline (${maxGapInWindow} min max gap before deadline).`;
        } else {
          reasonCode = 'insufficient_total_time';
          reason = `Insufficient open time before ${task.deadline} (${totalOpenInWindow} min available, ${remainingDuration} min needed).`;
        }
      } else {
        reasonCode = 'insufficient_total_time';
        reason = `Insufficient open time remaining (${totalOpenInWindow} min available, ${remainingDuration} min needed).`;
      }

      unscheduled.push({
        taskId: task.id,
        title: task.title,
        durationMinutes: remainingDuration,
        priority: task.priority,
        allowSplit: task.allowSplit,
        earliestStart: task.earliestStart,
        deadline: task.deadline,
        reasonCode,
        reason,
      });
      continue;
    }

    // Splittable task: simulate placing remainingDuration across windowGaps
    let remaining = remainingDuration;
    let focusUsedInChunk = 0;
    const candidatePlacements: PlannedInterval[] = [];

    for (const gap of windowGaps) {
      if (remaining <= 0) break;
      let cursor = gap.start;

      while (remaining > 0 && cursor < gap.end) {
        const available = gap.end - cursor;
        if (available <= 0) break;

        if (breakDurMin > 0) {
          const untilBreak = Math.max(1, breakEveryMin - focusUsedInChunk);
          const chunk = Math.min(remaining, available, untilBreak);

          candidatePlacements.push({
            kind: 'task',
            start: cursor,
            end: cursor + chunk,
            taskId: task.id,
            title: task.title,
            status: 'planned',
          });
          cursor += chunk;
          remaining -= chunk;
          focusUsedInChunk += chunk;

          if (focusUsedInChunk >= breakEveryMin) {
            const bStart = cursor;
            const bEnd = bStart + breakDurMin;
            const canContinueInGap =
              remaining > 0 &&
              bStart + Math.max(breakDurMin, bufferMin) < gap.end;
            const fitsBreakAfterFinish =
              remaining === 0 &&
              bEnd <= gap.end &&
              canPlaceBreakAt(bStart, bEnd);

            if (
              (canContinueInGap || fitsBreakAfterFinish) &&
              canPlaceBreakAt(bStart, bEnd)
            ) {
              candidatePlacements.push({
                kind: 'break',
                start: bStart,
                end: bEnd,
                taskId: null,
                title: 'Scheduled break',
                status: 'planned',
              });
              cursor = bStart + Math.max(breakDurMin, bufferMin);
              focusUsedInChunk = 0;
            } else {
              break;
            }
          }
        } else {
          const chunk = Math.min(remaining, available);
          candidatePlacements.push({
            kind: 'task',
            start: cursor,
            end: cursor + chunk,
            taskId: task.id,
            title: task.title,
            status: 'planned',
          });
          cursor += chunk;
          remaining -= chunk;
        }
      }
    }

    if (remaining === 0) {
      const existingLockedParts = scheduledTaskAndBreakIntervals.filter(
        (p) => p.kind === 'task' && p.taskId === task.id
      ).length;
      const newTaskParts = candidatePlacements.filter(
        (p) => p.kind === 'task'
      ).length;
      const totalParts = existingLockedParts + newTaskParts;

      // Update partIndex/partCount on locked blocks of this split task if needed
      if (existingLockedParts > 0 && totalParts > 1) {
        let lockedIdx = 0;
        for (const existing of scheduledTaskAndBreakIntervals) {
          if (existing.kind === 'task' && existing.taskId === task.id) {
            lockedIdx += 1;
            existing.partIndex = lockedIdx;
            existing.partCount = totalParts;
          }
        }
      }

      let partCounter = existingLockedParts;
      for (const candidate of candidatePlacements) {
        if (candidate.kind === 'task') {
          partCounter += 1;
          scheduledTaskAndBreakIntervals.push({
            ...candidate,
            partIndex: totalParts > 1 ? partCounter : undefined,
            partCount: totalParts > 1 ? totalParts : undefined,
          });
        } else {
          scheduledTaskAndBreakIntervals.push(candidate);
        }
      }
    } else {
      const totalOpenInWindow = windowGaps.reduce(
        (sum, g) => sum + (g.end - g.start),
        0
      );

      let reasonCode: UnscheduledTask['reasonCode'] = 'insufficient_total_time';
      let reason: string;

      if (task.deadline !== null) {
        const totalOpenWithoutDeadline = openGaps
          .map((g) => ({
            start: Math.max(g.start, taskWindowStart),
            end: g.end,
          }))
          .filter((g) => g.end > g.start)
          .reduce((sum, g) => sum + (g.end - g.start), 0);

        if (totalOpenWithoutDeadline >= remainingDuration) {
          reasonCode = 'missed_deadline';
          reason = `Only ${totalOpenInWindow} min available before the ${task.deadline} deadline (${remainingDuration} min needed).`;
        } else {
          reason = `Insufficient open time before ${task.deadline} (${totalOpenInWindow} min available, ${remainingDuration} min needed).`;
        }
      } else {
        reason = `Insufficient total open time remaining (${totalOpenInWindow} min available across open gaps, ${remainingDuration} min needed).`;
      }

      unscheduled.push({
        taskId: task.id,
        title: task.title,
        durationMinutes: remainingDuration,
        priority: task.priority,
        allowSplit: task.allowSplit,
        earliestStart: task.earliestStart,
        deadline: task.deadline,
        reasonCode,
        reason,
      });
    }
  }

  // 7. Assemble chronological ScheduledBlock list
  const blocks: ScheduledBlock[] = [];

  for (const c of commitments) {
    const startClock = toDatedClock(dateIso, nextDateIso, c.start);
    const endClock = toDatedClock(dateIso, nextDateIso, c.end);
    blocks.push({
      id: c.blockId,
      kind: c.kind,
      title: c.title,
      startDate: startClock.date,
      startTime: startClock.time,
      endDate: endClock.date,
      endTime: endClock.time,
      sourceItemId: c.sourceItemId,
      sourceRoutineId: c.sourceRoutineId,
      outsideAwakeWindow: c.outsideAwakeWindow || undefined,
      status: c.status,
    });
  }

  for (const entry of scheduledTaskAndBreakIntervals) {
    const startClock = toDatedClock(dateIso, nextDateIso, entry.start);
    const endClock = toDatedClock(dateIso, nextDateIso, entry.end);
    blocks.push({
      id: entry.existingBlockId ?? idFactory('blk'),
      kind: entry.kind,
      title: entry.title,
      startDate: startClock.date,
      startTime: startClock.time,
      endDate: endClock.date,
      endTime: endClock.time,
      sourceItemId: entry.taskId,
      sourceRoutineId: null,
      partIndex: entry.partIndex,
      partCount: entry.partCount,
      status: entry.status,
    });
  }

  const kindOrder: Record<ScheduledBlock['kind'], number> = {
    fixed_event: 0,
    routine: 1,
    task: 2,
    break: 3,
  };

  blocks.sort((a, b) => {
    const aStart = `${a.startDate}T${a.startTime}`;
    const bStart = `${b.startDate}T${b.startTime}`;
    if (aStart !== bStart) return aStart < bStart ? -1 : 1;

    const aEnd = `${a.endDate}T${a.endTime}`;
    const bEnd = `${b.endDate}T${b.endTime}`;
    if (aEnd !== bEnd) return aEnd < bEnd ? -1 : 1;

    return kindOrder[a.kind] - kindOrder[b.kind];
  });

  return {
    dateIso,
    nextDateIso,
    awakeStart,
    awakeEnd,
    isOvernight,
    commitments,
    conflicts,
    blocks,
    unscheduled,
    earliestResumeOffset,
  };
}

export interface GenerateScheduleOptions {
  dateIso: string;
  items: PlannerItem[];
  preferences: PlannerPreferences;
  revision: number;
  existingPlan?: DayPlan | null;
  minTaskStartOffset?: number;
  generatedAt?: string;
  idFactory?: (prefix: string) => string;
}

/**
 * Generates or regenerates a DayPlan while preserving recorded outcomes
 * (`completed` / `skipped` blocks) from `existingPlan` so regeneration
 * never brings back already completed or skipped work.
 */
export function generateDayPlan(options: GenerateScheduleOptions): DayPlan {
  const {
    dateIso,
    items,
    preferences,
    revision,
    existingPlan = null,
    minTaskStartOffset,
    generatedAt = new Date().toISOString(),
    idFactory = createStableId,
  } = options;

  const activeItemIds = new Set(items.map((item) => item.id));
  const lockedFixedStatuses = new Map<string, ScheduledBlockStatus>();
  const lockedTaskBlocks: ScheduledBlock[] = [];

  if (existingPlan) {
    for (const block of existingPlan.blocks) {
      if (block.status !== 'completed' && block.status !== 'skipped') continue;
      if (block.kind === 'fixed_event' && block.sourceItemId) {
        if (activeItemIds.has(block.sourceItemId)) {
          lockedFixedStatuses.set(block.sourceItemId, block.status);
        }
      } else if (block.kind === 'task' && block.sourceItemId) {
        if (activeItemIds.has(block.sourceItemId)) {
          lockedTaskBlocks.push({ ...block });
        }
      }
    }
  }

  const recoveryContext =
    existingPlan?.date === dateIso ? existingPlan.recoveryContext : undefined;
  const recoveryCutoff = recoveryContext
    ? toDayOffsetMinutes(
        dateIso,
        recoveryContext.cutoffDate,
        recoveryContext.cutoffTime
      )
    : null;
  const taskFloor = Math.max(minTaskStartOffset ?? 0, recoveryCutoff ?? 0);

  const core = buildCoreSchedule({
    dateIso,
    items,
    preferences,
    idFactory,
    lockedFixedStatuses,
    lockedTaskAndBreakBlocks: lockedTaskBlocks,
    minTaskStartOffset: taskFloor,
  });

  const awakeStartClock = toDatedClock(
    core.dateIso,
    core.nextDateIso,
    core.awakeStart
  );
  const awakeEndClock = toDatedClock(
    core.dateIso,
    core.nextDateIso,
    core.awakeEnd
  );

  return {
    id: idFactory('pln'),
    date: dateIso,
    revision,
    generatedAt,
    inputSignature: computePlanInputSignature(dateIso, items, preferences),
    awakeWindow: {
      startDate: awakeStartClock.date,
      startTime: awakeStartClock.time,
      endDate: awakeEndClock.date,
      endTime: awakeEndClock.time,
      isOvernight: core.isOvernight,
    },
    blocks: core.blocks,
    rescheduledBlocks: [],
    conflicts: core.conflicts,
    unscheduled: core.unscheduled,
    ...(recoveryContext ? { recoveryContext } : {}),
  };
}

/**
 * Resolves the default local clock baseline offset (minutes from `dateIso` 00:00)
 * clamped into the day's `[awakeStart, awakeEnd]` window.
 */
export function resolveDefaultDelayBaselineOffset(
  dateIso: string,
  preferences: PlannerPreferences,
  now: Date = new Date()
): number {
  const parsedDate = parseIsoLocalDate(dateIso);
  const nextDateIso = parsedDate
    ? formatIsoLocalDate(addDays(parsedDate, 1))
    : dateIso;

  const wakeMin = parseClockTimeMinutes(preferences.wakeTime) ?? 7 * 60;
  const sleepMinRaw = parseClockTimeMinutes(preferences.sleepTime) ?? 23 * 60;
  const isOvernight = sleepMinRaw <= wakeMin;
  const awakeStart = wakeMin;
  const awakeEnd = isOvernight ? MINUTES_PER_DAY + sleepMinRaw : sleepMinRaw;

  const nowDateIso = formatIsoLocalDate(now);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  let rawOffset: number;
  if (nowDateIso === dateIso) {
    rawOffset = nowMinutes;
  } else if (isOvernight && nowDateIso === nextDateIso) {
    rawOffset = MINUTES_PER_DAY + nowMinutes;
  } else if (nowDateIso < dateIso) {
    rawOffset = awakeStart;
  } else {
    rawOffset = awakeEnd;
  }

  return Math.max(awakeStart, Math.min(awakeEnd, rawOffset));
}

export interface PreviewDelayRecoveryOptions {
  plan: DayPlan;
  items: PlannerItem[];
  preferences: PlannerPreferences;
  delayMinutes: number;
  baselineOffset?: number;
  idFactory?: (prefix: string) => string;
}

/**
 * Previews delay recovery without mutating the current plan.
 * Keeps fixed events, routines, completed blocks, skipped blocks, and elapsed unfinished blocks in place.
 * Replans upcoming flexible work and eligible unplaced tasks from `baselineOffset + delayMinutes`.
 */
export function previewDelayRecovery(
  options: PreviewDelayRecoveryOptions
): DelayRecoveryPreview {
  const {
    plan,
    items,
    preferences,
    delayMinutes,
    baselineOffset = resolveDefaultDelayBaselineOffset(plan.date, preferences),
    idFactory = createStableId,
  } = options;

  if (!Number.isInteger(delayMinutes) || delayMinutes <= 0) {
    throw new Error('Delay minutes must be a positive whole number.');
  }

  const parsedDate = parseIsoLocalDate(plan.date);
  if (!parsedDate) {
    throw new Error(`Invalid plan date: ${plan.date}`);
  }
  const nextDateIso = formatIsoLocalDate(addDays(parsedDate, 1));

  const wakeMin = parseClockTimeMinutes(preferences.wakeTime) ?? 7 * 60;
  const sleepMinRaw = parseClockTimeMinutes(preferences.sleepTime) ?? 23 * 60;
  const isOvernight = sleepMinRaw <= wakeMin;
  const awakeStart = wakeMin;
  const awakeEnd = isOvernight ? MINUTES_PER_DAY + sleepMinRaw : sleepMinRaw;

  const clampedBaseline = Math.max(
    awakeStart,
    Math.min(awakeEnd, baselineOffset)
  );
  const cutoffOffset = clampedBaseline + delayMinutes;

  const lockedFixedStatuses = new Map<string, ScheduledBlockStatus>();
  const lockedTaskAndBreakBlocks: ScheduledBlock[] = [];
  const upcomingOldTaskBlocks: ScheduledBlock[] = [];

  for (const block of plan.blocks) {
    if (block.kind === 'fixed_event' && block.sourceItemId) {
      if (block.status === 'completed' || block.status === 'skipped') {
        lockedFixedStatuses.set(block.sourceItemId, block.status);
      }
      continue;
    }

    if (block.kind === 'routine') {
      continue;
    }

    const blockEndOffset = toDayOffsetMinutes(
      plan.date,
      block.endDate,
      block.endTime
    );

    if (block.kind === 'task') {
      if (block.status === 'completed' || block.status === 'skipped') {
        lockedTaskAndBreakBlocks.push({ ...block });
      } else if (block.status === 'planned' && blockEndOffset <= clampedBaseline) {
        // Elapsed unfinished block stays visible so user can still mark it complete or skipped
        lockedTaskAndBreakBlocks.push({ ...block });
      } else if (block.status === 'planned') {
        upcomingOldTaskBlocks.push(block);
      }
    } else if (block.kind === 'break') {
      if (blockEndOffset <= clampedBaseline) {
        lockedTaskAndBreakBlocks.push({ ...block });
      }
    }
  }

  const core = buildCoreSchedule({
    dateIso: plan.date,
    items,
    preferences,
    idFactory,
    lockedFixedStatuses,
    lockedTaskAndBreakBlocks,
    minTaskStartOffset: cutoffOffset,
  });

  // Preserve block IDs for any upcoming planned task block whose placement stayed identical
  const oldKey = (b: ScheduledBlock) =>
    `${b.sourceItemId ?? ''}|${b.startDate}|${b.startTime}|${b.endDate}|${b.endTime}`;
  const unchangedMap = new Map<string, ScheduledBlock>();
  for (const oldB of upcomingOldTaskBlocks) {
    unchangedMap.set(oldKey(oldB), oldB);
  }

  const candidateBlocks = core.blocks.map((block) => {
    if (block.kind === 'task' && block.status === 'planned') {
      const match = unchangedMap.get(oldKey(block));
      if (match) {
        return { ...block, id: match.id };
      }
    }
    return block;
  });

  // Identify moved or dropped old placements -> labeled 'rescheduled'
  const newBlockKeys = new Set(
    candidateBlocks
      .filter((b) => b.kind === 'task' && b.status === 'planned')
      .map(oldKey)
  );
  const newBlocksByTaskId = new Map<string, ScheduledBlock[]>();
  for (const b of candidateBlocks) {
    if (
      b.kind === 'task' &&
      b.status === 'planned' &&
      b.sourceItemId &&
      !unchangedMap.has(oldKey(b))
    ) {
      const list = newBlocksByTaskId.get(b.sourceItemId) ?? [];
      list.push(b);
      newBlocksByTaskId.set(b.sourceItemId, list);
    }
  }

  const rescheduledBlocks: ScheduledBlock[] = [];
  const movedBlocks: RecoveryBlockMove[] = [];
  const droppedBlocks: ScheduledBlock[] = [];

  for (const oldBlock of upcomingOldTaskBlocks) {
    if (newBlockKeys.has(oldKey(oldBlock))) {
      continue;
    }

    const rescheduledCopy: ScheduledBlock = {
      ...oldBlock,
      status: 'rescheduled',
    };
    rescheduledBlocks.push(rescheduledCopy);

    const replacements = oldBlock.sourceItemId
      ? newBlocksByTaskId.get(oldBlock.sourceItemId) ?? []
      : [];
    if (replacements.length > 0 && oldBlock.sourceItemId) {
      movedBlocks.push({
        taskId: oldBlock.sourceItemId,
        title: oldBlock.title,
        oldBlock: rescheduledCopy,
        newBlocks: replacements,
      });
    } else {
      droppedBlocks.push(rescheduledCopy);
    }
  }

  const asOfClock = toDatedClock(plan.date, nextDateIso, clampedBaseline);
  const cutoffClock = toDatedClock(plan.date, nextDateIso, cutoffOffset);
  const resumeClock =
    core.earliestResumeOffset !== null
      ? toDatedClock(plan.date, nextDateIso, core.earliestResumeOffset)
      : null;

  const awakeStartClock = toDatedClock(
    core.dateIso,
    core.nextDateIso,
    core.awakeStart
  );
  const awakeEndClock = toDatedClock(
    core.dateIso,
    core.nextDateIso,
    core.awakeEnd
  );

  return {
    dateIso: plan.date,
    sourcePlanId: plan.id,
    sourceRevision: plan.revision,
    sourceFingerprint: computePlanFingerprint(plan, items, preferences),
    recoveryContext: {
      delayMinutes,
      asOfDate: asOfClock.date,
      asOfTime: asOfClock.time,
      cutoffDate: cutoffClock.date,
      cutoffTime: cutoffClock.time,
      resumeDate: resumeClock ? resumeClock.date : null,
      resumeTime: resumeClock ? resumeClock.time : null,
    },
    movedBlocks,
    droppedBlocks,
    candidateBlocks,
    rescheduledBlocks,
    conflicts: core.conflicts,
    unscheduled: core.unscheduled,
    awakeWindow: {
      startDate: awakeStartClock.date,
      startTime: awakeStartClock.time,
      endDate: awakeEndClock.date,
      endTime: awakeEndClock.time,
      isOvernight: core.isOvernight,
    },
    inputSignature: computePlanInputSignature(plan.date, items, preferences),
  };
}

/**
 * Converts a validated DelayRecoveryPreview into a new DayPlan revision.
 */
export function applyDelayRecoveryPreview(options: {
  preview: DelayRecoveryPreview;
  revision: number;
  generatedAt?: string;
  idFactory?: (prefix: string) => string;
}): DayPlan {
  const {
    preview,
    revision,
    generatedAt = new Date().toISOString(),
    idFactory = createStableId,
  } = options;

  return {
    id: idFactory('pln'),
    date: preview.dateIso,
    revision,
    generatedAt,
    inputSignature: preview.inputSignature,
    awakeWindow: preview.awakeWindow,
    blocks: preview.candidateBlocks,
    rescheduledBlocks: preview.rescheduledBlocks,
    conflicts: preview.conflicts,
    unscheduled: preview.unscheduled,
    recoveryContext: preview.recoveryContext,
  };
}
