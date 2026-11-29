import type {
  ItemSource,
  PlannerDocument,
  PlannerPreferences,
} from './types.ts';

export const MANUAL_SOURCE: ItemSource = {
  app: 'manual',
  externalId: null,
};

export function getBrowserTimeZone(): string {
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return resolved && resolved.trim().length > 0 ? resolved : 'UTC';
  } catch {
    return 'UTC';
  }
}

export function createStableId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  const randomPart = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${randomPart}`;
}

export function createDefaultPreferences(): PlannerPreferences {
  return {
    wakeTime: '07:00',
    sleepTime: '23:00',
    recurringBlocks: [
      {
        id: 'routine_morning',
        title: 'Morning routine',
        startTime: '07:15',
        endTime: '07:45',
        enabled: true,
      },
      {
        id: 'routine_lunch',
        title: 'Midday meal break',
        startTime: '12:30',
        endTime: '13:15',
        enabled: true,
      },
      {
        id: 'routine_winddown',
        title: 'Evening wind-down',
        startTime: '22:15',
        endTime: '22:45',
        enabled: false,
      },
    ],
    breakPreferences: {
      everyMinutes: 90,
      durationMinutes: 10,
    },
    transitionBufferMinutes: 10,
  };
}

export function createDefaultPlannerDocument(
  timeZone: string = getBrowserTimeZone()
): PlannerDocument {
  return {
    version: 2,
    timeZone,
    preferences: createDefaultPreferences(),
    items: [],
    plansByDate: {},
  };
}
