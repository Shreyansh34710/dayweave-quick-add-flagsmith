export function startAssignment<T>(
  load: () => Promise<T | null>,
  settle: (value: T | null) => void,
  timeoutMs: number,
): () => void {
  let active = true;
  const finish = (value: T | null) => {
    if (!active) return;
    active = false;
    clearTimeout(timer);
    settle(value);
  };
  const timer = setTimeout(() => finish(null), timeoutMs);
  void Promise.resolve().then(load).then(finish, () => finish(null));
  return () => { active = false; clearTimeout(timer); };
}

export function createSaveGate() {
  let pending = false;
  let completed = false;
  return async (save: () => Promise<boolean>, onSuccess: () => void) => {
    if (pending || completed) return false;
    pending = true;
    try {
      const ok = await save();
      if (ok) {
        completed = true;
        onSuccess();
      }
      return ok;
    } finally {
      pending = false;
    }
  };
}
