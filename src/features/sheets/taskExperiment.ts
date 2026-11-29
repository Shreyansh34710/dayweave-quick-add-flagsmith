import flagsmith from '@flagsmith/flagsmith';

const ID_KEY = 'dayweave.experiment.anonymous-id';
const ATTEMPT_KEY = 'dayweave.experiment.task-entry-attempted';
const FLAG = 'task_entry_mode';

export type Assignment = { mode: 'manual' | 'presets'; firstAttempt: boolean; variant: string };

let initialization: Promise<boolean> | undefined;

function initialize(): Promise<boolean> {
  if (initialization) return initialization;
  initialization = (async () => {
    const environmentID = import.meta.env.VITE_FLAGSMITH_ENVIRONMENT_ID;
    if (!environmentID) return false;
    try {
      let id = localStorage.getItem(ID_KEY);
      if (!id) {
        id = crypto.randomUUID();
        localStorage.setItem(ID_KEY, id);
      }
      await flagsmith.init({ environmentID, enableEvents: true });
      await flagsmith.identify(id);
      return true;
    } catch {
      return false;
    }
  })();
  return initialization;
}

export async function getTaskAssignment(): Promise<Assignment | null> {
  if (!(await initialize())) return null;
  const flag = flagsmith.getAllFlags()[FLAG];
  if (!flag?.enabled || !flag.experiment?.inExperiment || !flag.variant ||
      (flag.value !== 'manual' && flag.value !== 'presets')) return null;
  try {
    const firstAttempt = localStorage.getItem(ATTEMPT_KEY) !== '1';
    return { mode: flag.value, firstAttempt, variant: flag.variant };
  } catch { return null; }
}

export function exposeTaskAssignment(assignment: Assignment): boolean {
  if (!assignment.firstAttempt) return false;
  try {
    if (localStorage.getItem(ATTEMPT_KEY) === '1') return false;
    localStorage.setItem(ATTEMPT_KEY, '1');
    flagsmith.trackExposureEvent(FLAG, { value: assignment.variant });
    void flagsmith.flushEvents().catch(() => {});
    return true;
  } catch { return false; }
}

export function recordFirstTaskSaved(): void {
  flagsmith.trackEvent('first_task_saved');
  void flagsmith.flushEvents().catch(() => {});
}
