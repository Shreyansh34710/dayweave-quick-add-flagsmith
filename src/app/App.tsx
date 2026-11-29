import { useEffect, useRef, useState } from 'react';
import { InboxTab } from '../features/inbox/InboxTab.tsx';
import {
  type InboxDraft,
  parseInboxMessage,
} from '../features/inbox/parseInboxMessage.ts';
import { ScheduleTab } from '../features/schedule/ScheduleTab.tsx';
import { SettingsTab } from '../features/settings/SettingsTab.tsx';
import {
  type ActiveSheetState,
  PlannerSheet,
} from '../features/sheets/PlannerSheet.tsx';
import { TasksTab } from '../features/tasks/TasksTab.tsx';
import { TodayTab } from '../features/today/TodayTab.tsx';
import { formatIsoLocalDate } from '../features/today/dateUtils.ts';
import {
  MANUAL_SOURCE,
  createStableId,
  getBrowserTimeZone,
} from '../planner/defaults.ts';
import {
  applyDelayRecoveryPreview,
  computePlanFingerprint,
  generateDayPlan,
  resolveDefaultDelayBaselineOffset,
} from '../planner/scheduler.ts';
import {
  CROSS_TAB_UPDATE_WARNING,
  didAnotherTabModifyPlannerStorage,
  loadPlannerDocument,
  savePlannerDocumentGuarded,
  type StorageSaveResult,
} from '../planner/storage.ts';
import type {
  DelayRecoveryPreview,
  PlannerDocument,
  PlannerItem,
  PlannerPreferences,
  ScheduledBlockStatus,
} from '../planner/types.ts';
import {
  validateFixedEventInput,
  validateFlexibleTaskInput,
} from '../planner/validation.ts';
import { HubIcon, type HubIconName } from './icons.tsx';
import {
  type ThemeMode,
  applyDocumentTheme,
  resolveInitialTheme,
  saveThemePreference,
} from './theme.ts';

type HubTab = 'Today' | 'Schedule' | 'Inbox' | 'Tasks' | 'Settings';

const TABS: Array<{ id: HubTab; icon: HubIconName }> = [
  { id: 'Today', icon: 'today' },
  { id: 'Schedule', icon: 'schedule' },
  { id: 'Inbox', icon: 'inbox' },
  { id: 'Tasks', icon: 'tasks' },
  { id: 'Settings', icon: 'settings' },
];

export function App() {
  const [initialLoad] = useState(() => loadPlannerDocument());
  const [documentState, setDocumentState] = useState<PlannerDocument>(
    () => initialLoad.document
  );

  const [initialThemeState] = useState(() => resolveInitialTheme());
  const [theme, setTheme] = useState<ThemeMode>(() => initialThemeState.theme);
  const explicitThemeChoiceRef = useRef(initialThemeState.hasExplicitChoice);

  const [now, setNow] = useState<Date>(() => new Date());
  const [activeTab, setActiveTab] = useState<HubTab>('Today');
  const [selectedDateIso, setSelectedDateIso] = useState<string>(() =>
    formatIsoLocalDate(new Date())
  );
  const [inboxDrafts, setInboxDrafts] = useState<InboxDraft[]>([]);
  const [activeSheet, setActiveSheet] = useState<ActiveSheetState | null>(null);
  const [sheetOpener, setSheetOpener] = useState<HTMLElement | null>(null);
  const [notice, setNotice] = useState<string>('');

  const [corruptedRaw, setCorruptedRaw] = useState<string | null>(() =>
    initialLoad.status === 'corrupted' ? initialLoad.rawCorruptedValue : null
  );
  const [storageWarning, setStorageWarning] = useState<string | null>(() => {
    if (
      initialLoad.status === 'corrupted' ||
      initialLoad.status === 'unavailable'
    ) {
      return initialLoad.error;
    }
    if (initialLoad.status === 'loaded' && initialLoad.migratedFromV1) {
      return 'Migrated your saved version 1 items and routine settings to DayWeave version 2.';
    }
    return null;
  });
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isStaleSaveError, setIsStaleSaveError] = useState(false);
  const [crossTabWarning, setCrossTabWarning] = useState<string | null>(null);

  const expectedRawRef = useRef<string | null>(initialLoad.rawStoredValue);
  const mainRef = useRef<HTMLElement | null>(null);
  const themeBtnRef = useRef<HTMLButtonElement | null>(null);

  // Sync theme attribute on <html>
  useEffect(() => {
    applyDocumentTheme(theme);
  }, [theme]);

  // Follow system theme until the user explicitly chooses a theme
  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return;
    }
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = (event: MediaQueryListEvent) => {
      if (explicitThemeChoiceRef.current) return;
      setTheme(event.matches ? 'dark' : 'light');
    };
    media.addEventListener('change', handleChange);
    return () => media.removeEventListener('change', handleChange);
  }, []);

  // Refresh live clock every 15 seconds (never mutates or completes tasks)
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(new Date());
    }, 15_000);
    return () => window.clearInterval(timer);
  }, []);

  // Warn immediately when another tab modifies DayWeave storage
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleStorage = (event: StorageEvent) => {
      let localStorageRef: Storage | undefined;
      try {
        localStorageRef = window.localStorage;
      } catch {
        localStorageRef = undefined;
      }
      if (
        didAnotherTabModifyPlannerStorage(
          event,
          expectedRawRef.current,
          localStorageRef
        )
      ) {
        setCrossTabWarning(CROSS_TAB_UPDATE_WARNING);
      }
    };

    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const openSheet = (
    next: ActiveSheetState,
    opener?: HTMLElement | null
  ) => {
    setSaveError(null);
    setIsStaleSaveError(false);
    setSheetOpener(
      opener ??
        (document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null)
    );
    setActiveSheet(next);
  };

  const closeSheet = () => {
    setActiveSheet(null);
  };

  const persistDocument = async (
    nextDoc: PlannerDocument,
    options: { preserveTimeZone?: boolean } = {}
  ): Promise<StorageSaveResult> => {
    const resolvedTimeZone = options.preserveTimeZone
      ? nextDoc.timeZone || getBrowserTimeZone()
      : getBrowserTimeZone();

    const docToPersist: PlannerDocument = {
      ...nextDoc,
      version: 2,
      timeZone: resolvedTimeZone,
      plansByDate: nextDoc.plansByDate,
    };

    const expectedRaw = expectedRawRef.current;
    const result = await savePlannerDocumentGuarded(docToPersist, {
      preserveCorruptedRaw: corruptedRaw,
      expectedRaw,
    });

    if (!result.ok) {
      setSaveError(result.error);
      setIsStaleSaveError(Boolean(result.stale));
      return result;
    }

    expectedRawRef.current = result.savedRaw;
    setSaveError(null);
    setIsStaleSaveError(false);
    setCrossTabWarning(null);
    setDocumentState(docToPersist);

    if (corruptedRaw !== null && result.backedUpCorruptedKey) {
      setCorruptedRaw(null);
      setStorageWarning(
        `Previously unreadable data was backed up under "${result.backedUpCorruptedKey}" before saving.`
      );
    }

    return result;
  };

  const upsertItemInList = (
    list: PlannerItem[],
    item: PlannerItem
  ): PlannerItem[] => {
    const exists = list.some((existing) => existing.id === item.id);
    return exists
      ? list.map((existing) => (existing.id === item.id ? item : existing))
      : [...list, item];
  };

  const handleSaveItem = async (item: PlannerItem): Promise<boolean> => {
    const nextItems = upsertItemInList(documentState.items, item);
    const result = await persistDocument({
      ...documentState,
      items: nextItems,
    });
    if (result.ok) {
      setNotice(`Saved "${item.title}".`);
    }
    return result.ok;
  };

  const handleDeleteItem = async (itemId: string): Promise<boolean> => {
    const nextItems = documentState.items.filter((item) => item.id !== itemId);
    const result = await persistDocument({
      ...documentState,
      items: nextItems,
    });
    if (result.ok) {
      setNotice('Item removed.');
    }
    return result.ok;
  };

  const handleSavePreferences = async (
    preferences: PlannerPreferences
  ): Promise<boolean> => {
    const result = await persistDocument({
      ...documentState,
      preferences,
    });
    if (result.ok) {
      setNotice('Routine settings saved.');
    }
    return result.ok;
  };

  const handleRestoreDocument = async (
    restoredDocument: PlannerDocument
  ): Promise<StorageSaveResult> => {
    return persistDocument(restoredDocument, { preserveTimeZone: true });
  };

  const buildGeneratedPlanForDate = (
    dateIso: string,
    items: PlannerItem[],
    preferences: PlannerPreferences,
    plansByDate: Record<string, PlannerDocument['plansByDate'][string]>
  ) => {
    const existingRevisions = plansByDate[dateIso] ?? [];
    const latestPlan =
      existingRevisions.length > 0
        ? existingRevisions[existingRevisions.length - 1]
        : null;

    const currentNow = new Date();
    const minTaskStartOffset =
      dateIso === formatIsoLocalDate(currentNow)
        ? resolveDefaultDelayBaselineOffset(dateIso, preferences, currentNow)
        : undefined;

    const nextPlan = generateDayPlan({
      dateIso,
      items,
      preferences,
      revision: existingRevisions.length + 1,
      existingPlan: latestPlan,
      minTaskStartOffset,
    });

    return {
      ...plansByDate,
      [dateIso]: [...existingRevisions, nextPlan],
    };
  };

  const handleGeneratePlan = async (dateIso: string): Promise<boolean> => {
    const nextPlansByDate = buildGeneratedPlanForDate(
      dateIso,
      documentState.items,
      documentState.preferences,
      documentState.plansByDate
    );

    const result = await persistDocument({
      ...documentState,
      plansByDate: nextPlansByDate,
    });
    if (result.ok) {
      setNotice('Schedule updated.');
    }
    return result.ok;
  };

  const handleUpdateBlockStatus = async (
    dateIso: string,
    blockId: string,
    nextStatus: ScheduledBlockStatus
  ): Promise<boolean> => {
    const revisions = documentState.plansByDate[dateIso] ?? [];
    if (revisions.length === 0) return false;

    const latestIndex = revisions.length - 1;
    const latestPlan = revisions[latestIndex];
    const updatedPlan = {
      ...latestPlan,
      blocks: latestPlan.blocks.map((block) =>
        block.id === blockId ? { ...block, status: nextStatus } : block
      ),
    };

    const nextRevisions = [...revisions];
    nextRevisions[latestIndex] = updatedPlan;

    const result = await persistDocument({
      ...documentState,
      plansByDate: {
        ...documentState.plansByDate,
        [dateIso]: nextRevisions,
      },
    });
    if (result.ok) {
      setNotice(`Block marked ${nextStatus}.`);
    }
    return result.ok;
  };

  const handleSetTaskOutcome = async (
    dateIso: string,
    taskId: string,
    nextStatus: ScheduledBlockStatus
  ): Promise<boolean> => {
    const revisions = documentState.plansByDate[dateIso] ?? [];
    if (revisions.length === 0) return false;

    const latestIndex = revisions.length - 1;
    const latestPlan = revisions[latestIndex];
    const updatedPlan = {
      ...latestPlan,
      blocks: latestPlan.blocks.map((block) => {
        if (block.kind !== 'task' || block.sourceItemId !== taskId) return block;
        if (nextStatus === 'planned') {
          return block.status === 'completed' || block.status === 'skipped'
            ? { ...block, status: 'planned' as const }
            : block;
        }
        return block.status === 'planned'
          ? { ...block, status: nextStatus }
          : block;
      }),
    };

    const nextRevisions = [...revisions];
    nextRevisions[latestIndex] = updatedPlan;

    const result = await persistDocument({
      ...documentState,
      plansByDate: {
        ...documentState.plansByDate,
        [dateIso]: nextRevisions,
      },
    });
    if (result.ok) {
      setNotice(`Task marked ${nextStatus}.`);
    }
    return result.ok;
  };

  const handleApplyRecovery = async (
    dateIso: string,
    preview: DelayRecoveryPreview
  ): Promise<boolean> => {
    const revisions = documentState.plansByDate[dateIso] ?? [];
    if (revisions.length === 0) return false;

    const latestPlan = revisions[revisions.length - 1];
    const currentFingerprint = computePlanFingerprint(
      latestPlan,
      documentState.items,
      documentState.preferences
    );
    if (currentFingerprint !== preview.sourceFingerprint) {
      setSaveError(
        'This recovery preview is out of date because the plan, block statuses, or inputs changed. Preview recovery again before applying.'
      );
      setIsStaleSaveError(false);
      return false;
    }

    const nextPlan = applyDelayRecoveryPreview({
      preview,
      revision: revisions.length + 1,
    });

    const result = await persistDocument({
      ...documentState,
      plansByDate: {
        ...documentState.plansByDate,
        [dateIso]: [...revisions, nextPlan],
      },
    });
    if (result.ok) {
      setNotice('Delay recovery applied.');
    }
    return result.ok;
  };

  const handleConfirmDraft = async (
    draft: InboxDraft,
    opener?: HTMLElement | null
  ) => {
    const nowIso = new Date().toISOString();

    if (draft.kind === 'fixed_event') {
      if (!draft.startTime || !draft.endTime) {
        openSheet(
          {
            kind: 'item',
            mode: 'editInbox',
            dateIso: draft.date,
            initialKind: 'fixed_event',
            item: null,
            draft,
          },
          opener
        );
        return;
      }

      const validation = validateFixedEventInput({
        title: draft.title,
        date: draft.date,
        startTime: draft.startTime,
        endTime: draft.endTime,
        notes: draft.notes,
      });

      if (!validation.ok) {
        openSheet(
          {
            kind: 'item',
            mode: 'editInbox',
            dateIso: draft.date,
            initialKind: 'fixed_event',
            item: null,
            draft,
          },
          opener
        );
        return;
      }

      const item: PlannerItem = {
        id: createStableId('evt'),
        kind: 'fixed_event',
        title: validation.value.title,
        date: validation.value.date,
        startTime: validation.value.startTime,
        endTime: validation.value.endTime,
        notes: validation.value.notes,
        source: MANUAL_SOURCE,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const ok = await handleSaveItem(item);
      if (ok) {
        setInboxDrafts((prev) => prev.filter((d) => d.id !== draft.id));
        setNotice(`Added "${item.title}" to your planner.`);
      }
      return;
    }

    const validation = validateFlexibleTaskInput({
      title: draft.title,
      date: draft.date,
      durationMinutes: String(draft.durationMinutes),
      earliestStart: '',
      deadline: draft.deadline,
      priority: draft.priority,
      allowSplit: draft.allowSplit,
      notes: draft.notes,
    });

    if (!validation.ok) {
      openSheet(
        {
          kind: 'item',
          mode: 'editInbox',
          dateIso: draft.date,
          initialKind: 'flexible_task',
          item: null,
          draft,
        },
        opener
      );
      return;
    }

    const item: PlannerItem = {
      id: createStableId('tsk'),
      kind: 'flexible_task',
      title: validation.value.title,
      date: validation.value.date,
      durationMinutes: validation.value.durationMinutes,
      earliestStart: validation.value.earliestStart,
      deadline: validation.value.deadline,
      priority: validation.value.priority,
      allowSplit: validation.value.allowSplit,
      notes: validation.value.notes,
      source: MANUAL_SOURCE,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const ok = await handleSaveItem(item);
    if (ok) {
      setInboxDrafts((prev) => prev.filter((d) => d.id !== draft.id));
      setNotice(`Added "${item.title}" to your planner.`);
    }
  };

  const handleConfirmScheduleInbox = async (
    draftId: string,
    item: PlannerItem,
    scheduleNow: boolean
  ): Promise<boolean> => {
    const nextItems = upsertItemInList(documentState.items, item);
    const nextPlansByDate = scheduleNow
      ? buildGeneratedPlanForDate(
          item.date,
          nextItems,
          documentState.preferences,
          documentState.plansByDate
        )
      : documentState.plansByDate;

    const result = await persistDocument({
      ...documentState,
      items: nextItems,
      plansByDate: nextPlansByDate,
    });

    if (result.ok) {
      setInboxDrafts((prev) => prev.filter((d) => d.id !== draftId));
      setNotice(`Scheduled "${item.title}".`);
    }
    return result.ok;
  };

  const handleToggleTheme = () => {
    const next: ThemeMode = theme === 'light' ? 'dark' : 'light';
    explicitThemeChoiceRef.current = true;
    saveThemePreference(next);
    setTheme(next);
    themeBtnRef.current?.focus();
  };

  const switchTab = (nextTab: HubTab) => {
    setActiveTab(nextTab);
    setNotice('');
    setSaveError(null);
    setIsStaleSaveError(false);
    window.scrollTo(0, 0);
    mainRef.current?.focus({ preventScroll: true });
  };

  const nextThemeLabel = theme === 'light' ? 'dark' : 'light';
  const bannerMessage = saveError ?? crossTabWarning ?? storageWarning;

  return (
    <>
      <div className="frame">
        <header className="app-header">
          <div className="brand">
            <span className="mark" aria-hidden="true">
              ◫
            </span>
            DayWeave
          </div>
          <div className="wrap">
            <button
              ref={themeBtnRef}
              type="button"
              className="quiet"
              aria-label={`Switch to ${nextThemeLabel} mode`}
              title={`Switch to ${nextThemeLabel} mode`}
              onClick={handleToggleTheme}
            >
              <HubIcon name={nextThemeLabel === 'dark' ? 'moon' : 'sun'} />
            </button>
          </div>
        </header>

        <main id="main" ref={mainRef} tabIndex={-1}>
          {bannerMessage && (
            <div
              className={saveError ? 'alert top-alert' : 'change top-alert'}
              role={saveError ? 'alert' : 'status'}
            >
              <div>
                <strong>
                  {saveError
                    ? isStaleSaveError
                      ? 'Reload required — newer changes exist in another tab'
                      : 'Could not save changes'
                    : crossTabWarning
                      ? 'Updated in another tab'
                      : 'Local storage notice'}
                </strong>
                <p>{bannerMessage}</p>
              </div>
              <div className="wrap">
                {(isStaleSaveError || crossTabWarning) && (
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                  >
                    Reload tab
                  </button>
                )}
                <button
                  type="button"
                  className="quiet"
                  onClick={() => {
                    setSaveError(null);
                    setIsStaleSaveError(false);
                    setCrossTabWarning(null);
                    setStorageWarning(null);
                  }}
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {activeTab === 'Today' && (
            <TodayTab
              now={now}
              items={documentState.items}
              preferences={documentState.preferences}
              plansByDate={documentState.plansByDate}
              onOpenAddItem={(dateIso, opener) =>
                openSheet(
                  {
                    kind: 'item',
                    mode: 'new',
                    dateIso,
                    initialKind: 'flexible_task',
                    item: null,
                    draft: null,
                  },
                  opener
                )
              }
              onOpenEditItem={(item, opener) =>
                openSheet(
                  {
                    kind: 'item',
                    mode: 'edit',
                    dateIso: item.date,
                    initialKind: item.kind,
                    item,
                    draft: null,
                  },
                  opener
                )
              }
              onOpenConflicts={(dateIso, opener) =>
                openSheet({ kind: 'conflicts', dateIso }, opener)
              }
              onOpenDelay={(dateIso, opener) =>
                openSheet({ kind: 'delay', dateIso }, opener)
              }
              onOpenRoutine={(opener) => openSheet({ kind: 'routine' }, opener)}
              onGeneratePlan={handleGeneratePlan}
              onUpdateBlockStatus={handleUpdateBlockStatus}
            />
          )}

          {activeTab === 'Schedule' && (
            <ScheduleTab
              today={now}
              selectedDateIso={selectedDateIso}
              items={documentState.items}
              preferences={documentState.preferences}
              plansByDate={documentState.plansByDate}
              onSelectDateIso={setSelectedDateIso}
              onOpenAddItem={(dateIso, opener) =>
                openSheet(
                  {
                    kind: 'item',
                    mode: 'new',
                    dateIso,
                    initialKind: 'flexible_task',
                    item: null,
                    draft: null,
                  },
                  opener
                )
              }
              onOpenEditItem={(item, opener) =>
                openSheet(
                  {
                    kind: 'item',
                    mode: 'edit',
                    dateIso: item.date,
                    initialKind: item.kind,
                    item,
                    draft: null,
                  },
                  opener
                )
              }
              onOpenConflicts={(dateIso, opener) =>
                openSheet({ kind: 'conflicts', dateIso }, opener)
              }
              onOpenDelay={(dateIso, opener) =>
                openSheet({ kind: 'delay', dateIso }, opener)
              }
              onOpenRoutine={(opener) => openSheet({ kind: 'routine' }, opener)}
              onGeneratePlan={handleGeneratePlan}
              onUpdateBlockStatus={handleUpdateBlockStatus}
            />
          )}

          {activeTab === 'Inbox' && (
            <InboxTab
              today={now}
              drafts={inboxDrafts}
              onOpenPaste={(opener) => openSheet({ kind: 'paste' }, opener)}
              onConfirmDraft={handleConfirmDraft}
              onEditDraft={(draft, opener) =>
                openSheet(
                  {
                    kind: 'item',
                    mode: 'editInbox',
                    dateIso: draft.date,
                    initialKind: draft.kind,
                    item: null,
                    draft,
                  },
                  opener
                )
              }
              onScheduleDraft={(draft, opener) =>
                openSheet(
                  {
                    kind: 'item',
                    mode: 'scheduleInbox',
                    dateIso: draft.date,
                    initialKind: draft.kind,
                    item: null,
                    draft,
                  },
                  opener
                )
              }
              onDismissDraft={(draftId) => {
                setInboxDrafts((prev) => prev.filter((d) => d.id !== draftId));
                setNotice('Inbox item dismissed.');
              }}
            />
          )}

          {activeTab === 'Tasks' && (
            <TasksTab
              today={now}
              selectedDateIso={selectedDateIso}
              items={documentState.items}
              plansByDate={documentState.plansByDate}
              onOpenAddTask={(dateIso, opener) =>
                openSheet(
                  {
                    kind: 'item',
                    mode: 'new',
                    dateIso,
                    initialKind: 'flexible_task',
                    item: null,
                    draft: null,
                  },
                  opener
                )
              }
              onOpenEditItem={(item, opener) =>
                openSheet(
                  {
                    kind: 'item',
                    mode: 'edit',
                    dateIso: item.date,
                    initialKind: item.kind,
                    item,
                    draft: null,
                  },
                  opener
                )
              }
              onOpenDelay={(dateIso, opener) =>
                openSheet({ kind: 'delay', dateIso }, opener)
              }
              onSaveItem={handleSaveItem}
              onGeneratePlan={handleGeneratePlan}
              onSetTaskOutcome={handleSetTaskOutcome}
            />
          )}

          {activeTab === 'Settings' && (
            <SettingsTab
              plannerDocument={documentState}
              preferences={documentState.preferences}
              onOpenRoutine={(opener) => openSheet({ kind: 'routine' }, opener)}
              onRestoreDocument={handleRestoreDocument}
            />
          )}

          {notice && (
            <p className="notice card" role="status">
              {notice}
            </p>
          )}
        </main>

        <nav className="bottom-nav" aria-label="Main navigation">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-current={activeTab === t.id ? 'page' : undefined}
              onClick={() => switchTab(t.id)}
            >
              <HubIcon name={t.icon} />
              <span>{t.id}</span>
            </button>
          ))}
        </nav>
      </div>

      <PlannerSheet
        sheet={activeSheet}
        openerElement={sheetOpener}
        items={documentState.items}
        preferences={documentState.preferences}
        plansByDate={documentState.plansByDate}
        saveError={saveError}
        isStaleSaveError={isStaleSaveError}
        onClose={closeSheet}
        onSwitchSheet={(next) => {
          setSaveError(null);
          setIsStaleSaveError(false);
          setActiveSheet(next);
        }}
        onSaveItem={handleSaveItem}
        onDeleteItem={handleDeleteItem}
        onSavePreferences={handleSavePreferences}
        onApplyRecovery={handleApplyRecovery}
        onSaveInboxDraft={(updatedDraft) => {
          setInboxDrafts((prev) =>
            prev.map((d) => (d.id === updatedDraft.id ? updatedDraft : d))
          );
          setNotice('Extracted details saved.');
        }}
        onConfirmScheduleInbox={handleConfirmScheduleInbox}
        onParsePaste={(rawText) => {
          const parsed = parseInboxMessage(
            rawText,
            now,
            documentState.preferences.breakPreferences.everyMinutes
          );
          if (!parsed) return;
          setInboxDrafts((prev) => [parsed, ...prev]);
          setActiveTab('Inbox');
          setActiveSheet({
            kind: 'item',
            mode: 'editInbox',
            dateIso: parsed.date,
            initialKind: parsed.kind,
            item: null,
            draft: parsed,
          });
        }}
      />
    </>
  );
}

export default App;
