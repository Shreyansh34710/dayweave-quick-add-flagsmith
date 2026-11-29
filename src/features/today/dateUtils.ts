const MS_PER_DAY = 86_400_000;

/** Returns today's local calendar date normalized to midnight. */
export function getTodayLocalDate(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

/** Returns a new local calendar date shifted by `deltaDays`. */
export function addDays(date: Date, deltaDays: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + deltaDays);
}

/** Checks whether two dates fall on the same local calendar day. */
export function isSameLocalDate(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** Formats a local calendar date as YYYY-MM-DD for `<time dateTime>`. */
export function formatIsoLocalDate(date: Date): string {
  const year = String(date.getFullYear());
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Parses a strict YYYY-MM-DD string into a local midnight Date, or returns null if invalid. */
export function parseIsoLocalDate(isoDate: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(year, month - 1, day);

  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return null;
  }

  return parsed;
}

/** Formats a prominent full date heading, e.g. "Friday, November 27, 2026". */
export function formatHeadingDate(date: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

/** Formats a compact date string, e.g. "Fri, Nov 27, 2026". */
export function formatShortDate(date: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

/** Computes exact calendar day difference using UTC midnights to avoid DST drift. */
export function diffCalendarDays(target: Date, baseline: Date): number {
  const targetUtc = Date.UTC(
    target.getFullYear(),
    target.getMonth(),
    target.getDate()
  );
  const baselineUtc = Date.UTC(
    baseline.getFullYear(),
    baseline.getMonth(),
    baseline.getDate()
  );
  return Math.round((targetUtc - baselineUtc) / MS_PER_DAY);
}

/** Returns a human-readable relative label compared to `today`. */
export function getRelativeDayLabel(selectedDate: Date, today: Date): string {
  const delta = diffCalendarDays(selectedDate, today);

  if (delta === 0) return 'Today';
  if (delta === -1) return 'Yesterday';
  if (delta === 1) return 'Tomorrow';
  if (delta < -1) return `${Math.abs(delta)} days ago`;
  return `In ${delta} days`;
}

/** Returns the 1-based day number within the calendar year. */
export function getDayOfYear(date: Date): number {
  const startOfYearUtc = Date.UTC(date.getFullYear(), 0, 1);
  const currentUtc = Date.UTC(
    date.getFullYear(),
    date.getMonth(),
    date.getDate()
  );
  return Math.round((currentUtc - startOfYearUtc) / MS_PER_DAY) + 1;
}

/** Returns the ISO-8601 week number (1..53) for a local calendar date. */
export function getIsoWeekNumber(date: Date): number {
  const utcDate = new Date(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())
  );
  const dayNum = utcDate.getUTCDay() || 7;
  utcDate.setUTCDate(utcDate.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utcDate.getUTCFullYear(), 0, 1));
  return Math.ceil(((utcDate.getTime() - yearStart.getTime()) / MS_PER_DAY + 1) / 7);
}
