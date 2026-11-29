import { parseIsoLocalDate } from '../features/today/dateUtils.ts';
import type {
  FixedEventFormValues,
  FlexibleTaskFormValues,
  PlannerPreferences,
  PreferencesFormValues,
  RecurringBlock,
} from './types.ts';

const MINUTES_PER_DAY = 24 * 60;

export function isValidIsoDate(value: string): boolean {
  return parseIsoLocalDate(value.trim()) !== null;
}

export function parseClockTimeMinutes(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours * 60 + minutes;
}

export function isValidClockTime(value: string): boolean {
  return parseClockTimeMinutes(value) !== null;
}

export function formatMinutesAsDuration(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes} min`;
  if (minutes === 0) return `${hours} hr`;
  return `${hours} hr ${minutes} min`;
}

export interface SleepWindowSummary {
  valid: boolean;
  isOvernight: boolean;
  awakeMinutes: number;
  label: string;
}

/**
 * Evaluates wake/sleep clock times.
 * Accepts overnight awake windows where `sleepTime < wakeTime` and labels next-day bedtime.
 */
export function describeSleepWindow(
  wakeTime: string,
  sleepTime: string
): SleepWindowSummary {
  const wakeMinutes = parseClockTimeMinutes(wakeTime);
  const sleepMinutes = parseClockTimeMinutes(sleepTime);

  if (wakeMinutes === null || sleepMinutes === null) {
    return {
      valid: false,
      isOvernight: false,
      awakeMinutes: 0,
      label: 'Enter valid wake and sleep times (HH:MM).',
    };
  }

  if (wakeMinutes === sleepMinutes) {
    return {
      valid: false,
      isOvernight: false,
      awakeMinutes: 0,
      label: 'Wake time and sleep time cannot be identical.',
    };
  }

  if (sleepMinutes > wakeMinutes) {
    const awakeMinutes = sleepMinutes - wakeMinutes;
    return {
      valid: true,
      isOvernight: false,
      awakeMinutes,
      label: `Same-day bedtime (${formatMinutesAsDuration(awakeMinutes)} awake)`,
    };
  }

  const awakeMinutes = MINUTES_PER_DAY - wakeMinutes + sleepMinutes;
  return {
    valid: true,
    isOvernight: true,
    awakeMinutes,
    label: `Bedtime falls on the next day — overnight awake window (${formatMinutesAsDuration(awakeMinutes)} awake)`,
  };
}

export type FixedEventErrors = Partial<
  Record<'title' | 'date' | 'startTime' | 'endTime', string>
>;

export interface ValidatedFixedEventData {
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  notes: string;
}

export type ValidationResult<T, E> =
  | { ok: true; value: T }
  | { ok: false; errors: E };

export function validateFixedEventInput(
  input: FixedEventFormValues
): ValidationResult<ValidatedFixedEventData, FixedEventErrors> {
  const errors: FixedEventErrors = {};
  const title = input.title.trim();
  const date = input.date.trim();
  const startTime = input.startTime.trim();
  const endTime = input.endTime.trim();
  const notes = input.notes.trim();

  if (!title) {
    errors.title = 'Enter a title for this event.';
  }

  if (!isValidIsoDate(date)) {
    errors.date = 'Choose a valid calendar date (YYYY-MM-DD).';
  }

  const startMinutes = parseClockTimeMinutes(startTime);
  if (startMinutes === null) {
    errors.startTime = 'Enter a valid start time (HH:MM).';
  }

  const endMinutes = parseClockTimeMinutes(endTime);
  if (endMinutes === null) {
    errors.endTime = 'Enter a valid end time (HH:MM).';
  }

  if (
    startMinutes !== null &&
    endMinutes !== null &&
    endMinutes <= startMinutes
  ) {
    errors.endTime =
      'End time must be after start time on the selected date.';
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      title,
      date,
      startTime,
      endTime,
      notes,
    },
  };
}

export type FlexibleTaskErrors = Partial<
  Record<'title' | 'date' | 'durationMinutes' | 'earliestStart' | 'deadline', string>
>;

export interface ValidatedFlexibleTaskData {
  title: string;
  date: string;
  durationMinutes: number;
  earliestStart: string | null;
  deadline: string | null;
  priority: FlexibleTaskFormValues['priority'];
  allowSplit: boolean;
  notes: string;
}

function parsePositiveInteger(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num <= 0) return null;
  return num;
}

function parseNonNegativeInteger(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num < 0) return null;
  return num;
}

export function validateFlexibleTaskInput(
  input: FlexibleTaskFormValues
): ValidationResult<ValidatedFlexibleTaskData, FlexibleTaskErrors> {
  const errors: FlexibleTaskErrors = {};
  const title = input.title.trim();
  const date = input.date.trim();
  const earliestRaw = input.earliestStart.trim();
  const deadlineRaw = input.deadline.trim();
  const notes = input.notes.trim();

  if (!title) {
    errors.title = 'Enter a title for this task.';
  }

  if (!isValidIsoDate(date)) {
    errors.date = 'Choose a valid calendar date (YYYY-MM-DD).';
  }

  const durationMinutes = parsePositiveInteger(input.durationMinutes);
  if (durationMinutes === null) {
    errors.durationMinutes = 'Enter a positive duration in whole minutes.';
  } else if (durationMinutes > MINUTES_PER_DAY) {
    errors.durationMinutes =
      'Duration for a single calendar date cannot exceed 1,440 minutes (24 hours).';
  }

  let earliestMinutes: number | null = null;
  if (earliestRaw !== '') {
    earliestMinutes = parseClockTimeMinutes(earliestRaw);
    if (earliestMinutes === null) {
      errors.earliestStart = 'Enter a valid earliest start time (HH:MM).';
    }
  }

  let deadlineMinutes: number | null = null;
  if (deadlineRaw !== '') {
    deadlineMinutes = parseClockTimeMinutes(deadlineRaw);
    if (deadlineMinutes === null) {
      errors.deadline = 'Enter a valid deadline time (HH:MM).';
    }
  }

  if (
    earliestMinutes !== null &&
    deadlineMinutes !== null &&
    deadlineMinutes <= earliestMinutes
  ) {
    errors.deadline =
      'Deadline must be after earliest start on the saved date.';
  } else if (durationMinutes !== null && durationMinutes <= MINUTES_PER_DAY) {
    if (earliestMinutes !== null && deadlineMinutes !== null) {
      const windowMinutes = deadlineMinutes - earliestMinutes;
      if (windowMinutes < durationMinutes) {
        errors.deadline = `Window between ${earliestRaw} and ${deadlineRaw} (${windowMinutes} min) is shorter than task duration (${durationMinutes} min).`;
      }
    } else if (earliestMinutes !== null) {
      const remainingInDay = MINUTES_PER_DAY - earliestMinutes;
      if (remainingInDay < durationMinutes) {
        errors.earliestStart = `Starting at ${earliestRaw} leaves only ${remainingInDay} min on the saved date for a ${durationMinutes} min task.`;
      }
    } else if (deadlineMinutes !== null) {
      if (deadlineMinutes < durationMinutes) {
        errors.deadline = `A ${deadlineRaw} deadline leaves only ${deadlineMinutes} min from midnight for a ${durationMinutes} min task.`;
      }
    }
  }

  if (Object.keys(errors).length > 0 || durationMinutes === null) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      title,
      date,
      durationMinutes,
      earliestStart: earliestRaw === '' ? null : earliestRaw,
      deadline: deadlineRaw === '' ? null : deadlineRaw,
      priority: input.priority,
      allowSplit: input.allowSplit,
      notes,
    },
  };
}

export interface RecurringBlockErrors {
  title?: string;
  startTime?: string;
  endTime?: string;
}

export interface PreferencesValidationErrors {
  wakeTime?: string;
  sleepTime?: string;
  breakEveryMinutes?: string;
  breakDurationMinutes?: string;
  transitionBufferMinutes?: string;
  recurringBlocks: Record<string, RecurringBlockErrors>;
}

export function validatePreferencesInput(
  input: PreferencesFormValues
): ValidationResult<PlannerPreferences, PreferencesValidationErrors> {
  const errors: PreferencesValidationErrors = {
    recurringBlocks: {},
  };

  const wakeTime = input.wakeTime.trim();
  const sleepTime = input.sleepTime.trim();
  const wakeMinutes = parseClockTimeMinutes(wakeTime);
  const sleepMinutes = parseClockTimeMinutes(sleepTime);

  if (wakeMinutes === null) {
    errors.wakeTime = 'Enter a valid wake time (HH:MM).';
  }
  if (sleepMinutes === null) {
    errors.sleepTime = 'Enter a valid sleep time (HH:MM).';
  }
  if (
    wakeMinutes !== null &&
    sleepMinutes !== null &&
    wakeMinutes === sleepMinutes
  ) {
    errors.sleepTime = 'Sleep time must differ from wake time.';
  }

  const breakEvery = parsePositiveInteger(input.breakEveryMinutes);
  if (breakEvery === null || breakEvery < 15 || breakEvery > 360) {
    errors.breakEveryMinutes = 'Enter a focus interval between 15 and 360 minutes.';
  }

  const breakDuration = parseNonNegativeInteger(input.breakDurationMinutes);
  if (breakDuration === null || breakDuration > 120) {
    errors.breakDurationMinutes = 'Enter a break duration between 0 and 120 minutes.';
  }

  const transitionBuffer = parseNonNegativeInteger(input.transitionBufferMinutes);
  if (transitionBuffer === null || transitionBuffer > 120) {
    errors.transitionBufferMinutes =
      'Enter a transition buffer between 0 and 120 minutes.';
  }

  const validatedBlocks: RecurringBlock[] = [];

  for (const block of input.recurringBlocks) {
    const blockErrors: RecurringBlockErrors = {};
    const title = block.title.trim();
    const startTime = block.startTime.trim();
    const endTime = block.endTime.trim();
    const startMin = parseClockTimeMinutes(startTime);
    const endMin = parseClockTimeMinutes(endTime);

    if (!title) {
      blockErrors.title = 'Enter a block title.';
    }
    if (startMin === null) {
      blockErrors.startTime = 'Enter a valid start time.';
    }
    if (endMin === null) {
      blockErrors.endTime = 'Enter a valid end time.';
    }
    if (startMin !== null && endMin !== null && endMin <= startMin) {
      blockErrors.endTime = 'End time must be after start time.';
    }

    if (Object.keys(blockErrors).length > 0) {
      errors.recurringBlocks[block.id] = blockErrors;
    } else {
      validatedBlocks.push({
        id: block.id,
        title,
        startTime,
        endTime,
        enabled: block.enabled,
      });
    }
  }

  const hasTopLevelErrors =
    Boolean(errors.wakeTime) ||
    Boolean(errors.sleepTime) ||
    Boolean(errors.breakEveryMinutes) ||
    Boolean(errors.breakDurationMinutes) ||
    Boolean(errors.transitionBufferMinutes);

  if (
    hasTopLevelErrors ||
    Object.keys(errors.recurringBlocks).length > 0 ||
    breakEvery === null ||
    breakDuration === null ||
    transitionBuffer === null
  ) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      wakeTime,
      sleepTime,
      recurringBlocks: validatedBlocks,
      breakPreferences: {
        everyMinutes: breakEvery,
        durationMinutes: breakDuration,
      },
      transitionBufferMinutes: transitionBuffer,
    },
  };
}
