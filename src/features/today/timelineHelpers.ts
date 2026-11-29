import {
  addDays,
  diffCalendarDays,
  formatIsoLocalDate,
  parseIsoLocalDate,
} from './dateUtils.ts';
import {
  computeBlockDurationMinutes,
  computeTaskProgressSummary,
  toDayOffsetMinutes,
} from '../../planner/scheduler.ts';
import type {
  DayPlan,
  FixedEventItem,
  FlexibleTaskItem,
  PlannerItem,
  ScheduledBlock,
  ScheduledBlockStatus,
} from '../../planner/types.ts';
import { parseClockTimeMinutes } from '../../planner/validation.ts';

export const STATUS_LABELS: Record<ScheduledBlockStatus, string> = {
  planned: 'Planned',
  completed: 'Completed',
  skipped: 'Skipped',
  rescheduled: 'Rescheduled',
};

export function formatMinutes12Hour(totalMinutes: number | null | undefined): string {
  if (totalMinutes === null || totalMinutes === undefined) return 'Unscheduled';
  const normalized = ((totalMinutes % 1440) + 1440) % 1440;
  const hour24 = Math.floor(normalized / 60);
  const minute = normalized % 60;
  const hour12 = hour24 % 12 || 12;
  const suffix = hour24 < 12 ? 'AM' : 'PM';
  return `${hour12}:${String(minute).padStart(2, '0')} ${suffix}`;
}

export function formatClock12Hour(clockTime: string | null | undefined): string {
  if (!clockTime) return 'Unscheduled';
  const mins = parseClockTimeMinutes(clockTime);
  if (mins === null) return clockTime;
  return formatMinutes12Hour(mins);
}

export function formatHubDateLabel(date: Date): string {
  return date.toLocaleDateString('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
}

export function formatHubShortWeekday(date: Date): string {
  return date.toLocaleDateString('en-IN', { weekday: 'short' });
}

export function formatHubDayLabel(dateIso: string, today: Date): string {
  const parsed = parseIsoLocalDate(dateIso);
  if (!parsed) return dateIso;
  const delta = diffCalendarDays(parsed, today);
  if (delta === 0) return 'Today';
  if (delta === 1) return 'Tomorrow';
  if (delta === -1) return 'Yesterday';
  return formatHubDateLabel(parsed);
}

export function formatCompactMonthDay(dateIso: string): string {
  const parsed = parseIsoLocalDate(dateIso);
  if (!parsed) return dateIso;
  return parsed.toLocaleDateString('en-IN', {
    month: 'short',
    day: 'numeric',
  });
}

export function getGreetingForDate(now: Date): string {
  const hour = now.getHours();
  if (hour < 12) return 'Good morning.';
  if (hour < 18) return 'Good afternoon.';
  return 'Good evening.';
}

export function getNowOffsetMinutes(planDateIso: string, now: Date): number {
  const todayIso = formatIsoLocalDate(now);
  const clockMinutes = now.getHours() * 60 + now.getMinutes();
  const parsedPlan = parseIsoLocalDate(planDateIso);
  const parsedToday = parseIsoLocalDate(todayIso);
  if (!parsedPlan || !parsedToday) return clockMinutes;
  const dayDiff = diffCalendarDays(parsedToday, parsedPlan);
  return dayDiff * 1440 + clockMinutes;
}

export function describeBlockPlacementReason(
  block: ScheduledBlock,
  task: FlexibleTaskItem | null,
  plan: DayPlan
): string {
  const dur = computeBlockDurationMinutes(block);
  const parts: string[] = [];

  if (plan.recoveryContext) {
    parts.push(
      `Placed at or after the ${formatClock12Hour(plan.recoveryContext.cutoffTime)} recovery cutoff.`
    );
  }
  if (task?.earliestStart) {
    parts.push(`Respects earliest start (${formatClock12Hour(task.earliestStart)}).`);
  }
  if (task?.deadline) {
    parts.push(`Scheduled before the ${formatClock12Hour(task.deadline)} deadline.`);
  }
  if (parts.length === 0) {
    parts.push(
      `This ${dur}-minute block fits around fixed commitments, routines, and transition buffers.`
    );
  }
  return parts.join(' ');
}

export type DerivedTaskState = 'planned' | 'completed' | 'skipped' | 'rescheduled';

export function deriveTaskSummaryState(
  task: FlexibleTaskItem,
  plan: DayPlan | null
): {
  status: DerivedTaskState;
  isUnscheduled: boolean;
  progressLabel: string | null;
  firstBlockStartOffset: number | null;
  primaryPlannedBlockId: string | null;
} {
  if (!plan) {
    return {
      status: 'planned',
      isUnscheduled: true,
      progressLabel: null,
      firstBlockStartOffset: null,
      primaryPlannedBlockId: null,
    };
  }

  const progress = computeTaskProgressSummary(task, plan);
  const taskBlocks = plan.blocks.filter(
    (b) => b.kind === 'task' && b.sourceItemId === task.id
  );
  const plannedBlock = taskBlocks.find((b) => b.status === 'planned') ?? null;
  const wasRescheduled = plan.rescheduledBlocks.some(
    (b) => b.sourceItemId === task.id
  );
  const isUnscheduled =
    plan.unscheduled.some((u) => u.taskId === task.id) || taskBlocks.length === 0;

  let status: DerivedTaskState = 'planned';
  if (
    taskBlocks.length > 0 &&
    progress.completedMinutes > 0 &&
    progress.plannedMinutes === 0 &&
    progress.remainingUnscheduledMinutes === 0
  ) {
    status = 'completed';
  } else if (
    taskBlocks.length > 0 &&
    progress.skippedMinutes > 0 &&
    progress.plannedMinutes === 0 &&
    progress.completedMinutes === 0
  ) {
    status = 'skipped';
  } else if (wasRescheduled && progress.plannedMinutes > 0) {
    status = 'rescheduled';
  }

  const progressParts: string[] = [];
  if (progress.completedMinutes > 0) {
    progressParts.push(`${progress.completedMinutes}/${progress.totalMinutes} min completed`);
  }
  if (progress.skippedMinutes > 0) {
    progressParts.push(`${progress.skippedMinutes} min skipped`);
  }

  const firstBlockStartOffset =
    taskBlocks.length > 0
      ? toDayOffsetMinutes(plan.date, taskBlocks[0].startDate, taskBlocks[0].startTime)
      : null;

  return {
    status,
    isUnscheduled,
    progressLabel: progressParts.length > 0 ? progressParts.join(' · ') : null,
    firstBlockStartOffset,
    primaryPlannedBlockId: plannedBlock?.id ?? null,
  };
}

export function getTomorrowCommitmentSummary(
  items: PlannerItem[],
  plansByDate: Record<string, DayPlan[]>,
  today: Date
): string | null {
  const tomorrowIso = formatIsoLocalDate(addDays(today, 1));
  const tomorrowRevisions = plansByDate[tomorrowIso] ?? [];
  const tomorrowPlan =
    tomorrowRevisions.length > 0
      ? tomorrowRevisions[tomorrowRevisions.length - 1]
      : null;

  if (tomorrowPlan) {
    const firstOpen = tomorrowPlan.blocks.find(
      (b) => b.kind !== 'break' && b.status === 'planned'
    );
    if (firstOpen) {
      return `Tomorrow starts with ${firstOpen.title} at ${formatClock12Hour(firstOpen.startTime)}.`;
    }
  }

  const tomorrowEvents = items
    .filter(
      (item): item is FixedEventItem =>
        item.date === tomorrowIso && item.kind === 'fixed_event'
    )
    .sort((a, b) => a.startTime.localeCompare(b.startTime));
  if (tomorrowEvents.length > 0) {
    return `Tomorrow starts with ${tomorrowEvents[0].title} at ${formatClock12Hour(tomorrowEvents[0].startTime)}.`;
  }

  return null;
}
