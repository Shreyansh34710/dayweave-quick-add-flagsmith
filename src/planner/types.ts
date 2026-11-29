export type ItemKind = 'fixed_event' | 'flexible_task';

export type TaskPriority = 'low' | 'medium' | 'high';

export interface ItemSource {
  app: 'manual';
  externalId: null;
}

export interface FixedEventItem {
  id: string;
  kind: 'fixed_event';
  title: string;
  date: string; // YYYY-MM-DD (local calendar date)
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  notes: string;
  source: ItemSource;
  createdAt: string;
  updatedAt: string;
}

export interface FlexibleTaskItem {
  id: string;
  kind: 'flexible_task';
  title: string;
  date: string; // YYYY-MM-DD (local calendar date)
  durationMinutes: number;
  earliestStart: string | null; // HH:MM | null
  deadline: string | null; // HH:MM | null
  priority: TaskPriority;
  allowSplit: boolean;
  notes: string;
  source: ItemSource;
  createdAt: string;
  updatedAt: string;
}

export type PlannerItem = FixedEventItem | FlexibleTaskItem;

export interface RecurringBlock {
  id: string;
  title: string;
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  enabled: boolean;
}

export interface BreakPreferences {
  everyMinutes: number;
  durationMinutes: number;
}

export interface PlannerPreferences {
  wakeTime: string; // HH:MM
  sleepTime: string; // HH:MM
  recurringBlocks: RecurringBlock[];
  breakPreferences: BreakPreferences;
  transitionBufferMinutes: number;
}

export type ScheduledBlockKind =
  | 'fixed_event'
  | 'routine'
  | 'task'
  | 'break';

export type ScheduledBlockStatus =
  | 'planned'
  | 'completed'
  | 'skipped'
  | 'rescheduled';

export interface ScheduledBlock {
  id: string;
  kind: ScheduledBlockKind;
  title: string;
  startDate: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  endDate: string; // YYYY-MM-DD
  endTime: string; // HH:MM
  sourceItemId: string | null;
  sourceRoutineId: string | null;
  partIndex?: number;
  partCount?: number;
  outsideAwakeWindow?: boolean;
  status: ScheduledBlockStatus;
}

export type ConflictKind =
  | 'event_routine_overlap'
  | 'event_event_overlap'
  | 'routine_routine_overlap'
  | 'outside_awake_window';

export interface ScheduleConflict {
  id: string;
  kind: ConflictKind;
  message: string;
  blockIds: string[];
  sourceItemIds: string[];
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
}

export type UnscheduledReasonCode =
  | 'no_continuous_gap'
  | 'insufficient_total_time'
  | 'missed_deadline'
  | 'outside_awake_window';

export interface UnscheduledTask {
  taskId: string;
  title: string;
  durationMinutes: number;
  priority: TaskPriority;
  allowSplit: boolean;
  earliestStart: string | null;
  deadline: string | null;
  reasonCode: UnscheduledReasonCode;
  reason: string;
}

export interface DayPlanAwakeWindow {
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  isOvernight: boolean;
}

export interface DelayRecoveryContext {
  delayMinutes: number;
  asOfDate: string;
  asOfTime: string;
  cutoffDate: string;
  cutoffTime: string;
  resumeDate: string | null;
  resumeTime: string | null;
}

export interface DayPlan {
  id: string;
  date: string; // YYYY-MM-DD planning date
  revision: number;
  generatedAt: string;
  inputSignature: string;
  awakeWindow: DayPlanAwakeWindow;
  blocks: ScheduledBlock[];
  rescheduledBlocks: ScheduledBlock[];
  conflicts: ScheduleConflict[];
  unscheduled: UnscheduledTask[];
  recoveryContext?: DelayRecoveryContext;
}

export interface RecoveryBlockMove {
  taskId: string;
  title: string;
  oldBlock: ScheduledBlock;
  newBlocks: ScheduledBlock[];
}

export interface DelayRecoveryPreview {
  dateIso: string;
  sourcePlanId: string;
  sourceRevision: number;
  sourceFingerprint: string;
  recoveryContext: DelayRecoveryContext;
  movedBlocks: RecoveryBlockMove[];
  droppedBlocks: ScheduledBlock[];
  candidateBlocks: ScheduledBlock[];
  rescheduledBlocks: ScheduledBlock[];
  conflicts: ScheduleConflict[];
  unscheduled: UnscheduledTask[];
  awakeWindow: DayPlanAwakeWindow;
  inputSignature: string;
}

export interface TaskProgressSummary {
  taskId: string;
  totalMinutes: number;
  completedMinutes: number;
  skippedMinutes: number;
  plannedMinutes: number;
  remainingUnscheduledMinutes: number;
}

export interface PlannerDocumentV1 {
  version: 1;
  timeZone: string;
  preferences: PlannerPreferences;
  items: PlannerItem[];
}

export interface PlannerDocument {
  version: 2;
  timeZone: string;
  preferences: PlannerPreferences;
  items: PlannerItem[];
  plansByDate: Record<string, DayPlan[]>;
}

export interface FixedEventFormValues {
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  notes: string;
}

export interface FlexibleTaskFormValues {
  title: string;
  date: string;
  durationMinutes: string;
  earliestStart: string;
  deadline: string;
  priority: TaskPriority;
  allowSplit: boolean;
  notes: string;
}

export interface PreferencesFormValues {
  wakeTime: string;
  sleepTime: string;
  recurringBlocks: RecurringBlock[];
  breakEveryMinutes: string;
  breakDurationMinutes: string;
  transitionBufferMinutes: string;
}
