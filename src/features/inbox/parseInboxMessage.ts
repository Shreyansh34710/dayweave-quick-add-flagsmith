import { addDays, formatIsoLocalDate, getTodayLocalDate } from '../today/dateUtils.ts';
import { createStableId } from '../../planner/defaults.ts';
import type { ItemKind, TaskPriority } from '../../planner/types.ts';

export interface InboxDraft {
  id: string;
  kind: ItemKind;
  title: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:MM or '' when not parsed
  endTime: string; // HH:MM or ''
  durationMinutes: number;
  deadline: string; // HH:MM or ''
  priority: TaskPriority;
  allowSplit: boolean;
  notes: string;
  sourceLabel: string;
  rawText: string;
}

function formatClockMinutes(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, totalMinutes));
  const hours = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mins = String(clamped % 60).padStart(2, '0');
  return `${hours}:${mins}`;
}

/**
 * Parses pasted free-form text locally into an editable InboxDraft.
 * Nothing is added to the planner until the user explicitly confirms.
 */
export function parseInboxMessage(
  rawInput: string,
  baseDate: Date = getTodayLocalDate(),
  defaultDurationMinutes = 45
): InboxDraft | null {
  const rawText = rawInput.trim();
  const parts = rawText
    .split(/[·\n]/)
    .map((segment) => segment.trim())
    .filter(Boolean);

  if (parts.length === 0) return null;

  const isFixed = /\b(meeting|call|lecture|check-in|standup|sync|appointment)\b/i.test(
    rawText
  );
  const kind: ItemKind = isFixed ? 'fixed_event' : 'flexible_task';

  const targetDate = /\btomorrow\b/i.test(rawText)
    ? addDays(baseDate, 1)
    : baseDate;
  const date = formatIsoLocalDate(targetDate);

  const durationMatch = /\b(\d+)\s*min/i.exec(rawText);
  const durationMinutes = durationMatch
    ? Math.min(720, Math.max(1, Number(durationMatch[1])))
    : Math.min(720, Math.max(1, defaultDurationMinutes));

  const timeMatch = /\b(\d{1,2}):(\d{2})\s*(am|pm)?\b/i.exec(rawText);
  let parsedMinutes: number | null = null;
  if (timeMatch) {
    const rawHour = Number(timeMatch[1]);
    const rawMin = Number(timeMatch[2]);
    const meridiem = timeMatch[3]?.toLowerCase();
    if (rawMin >= 0 && rawMin < 60) {
      if (meridiem) {
        if (rawHour >= 1 && rawHour <= 12) {
          const hour24 = (rawHour % 12) + (meridiem === 'pm' ? 12 : 0);
          parsedMinutes = hour24 * 60 + rawMin;
        }
      } else if (rawHour >= 0 && rawHour <= 23) {
        parsedMinutes = rawHour * 60 + rawMin;
      }
    }
  }

  const parsedClock =
    parsedMinutes !== null && parsedMinutes < 1440
      ? formatClockMinutes(parsedMinutes)
      : '';

  const endTime =
    isFixed && parsedMinutes !== null
      ? formatClockMinutes(Math.min(23 * 60 + 59, parsedMinutes + durationMinutes))
      : '';

  return {
    id: createStableId('draft'),
    kind,
    title: parts[0].slice(0, 100),
    date,
    startTime: isFixed ? parsedClock : '',
    endTime,
    durationMinutes,
    deadline: !isFixed ? parsedClock : '',
    priority: 'medium',
    allowSplit: false,
    notes: '',
    sourceLabel: 'Pasted text',
    rawText,
  };
}
