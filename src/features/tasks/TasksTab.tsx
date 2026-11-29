import { useState } from 'react';
import type {
  DayPlan,
  FlexibleTaskItem,
  PlannerItem,
  ScheduledBlockStatus,
} from '../../planner/types.ts';
import {
  STATUS_LABELS,
  deriveTaskSummaryState,
  formatClock12Hour,
  formatHubDayLabel,
} from '../today/timelineHelpers.ts';

type TaskGroup = 'Pending' | 'Completed';
type StatusFilter = 'All' | ScheduledBlockStatus;

interface TasksTabProps {
  today: Date;
  selectedDateIso: string;
  items: PlannerItem[];
  plansByDate: Record<string, DayPlan[]>;
  onOpenAddTask: (dateIso: string, opener?: HTMLElement | null) => void;
  onOpenEditItem: (item: PlannerItem, opener?: HTMLElement | null) => void;
  onOpenDelay: (dateIso: string, opener?: HTMLElement | null) => void;
  onSaveItem: (item: PlannerItem) => Promise<boolean>;
  onGeneratePlan: (dateIso: string) => Promise<boolean>;
  onSetTaskOutcome: (
    dateIso: string,
    taskId: string,
    nextStatus: ScheduledBlockStatus
  ) => Promise<boolean>;
}

function sourceLabel(item: FlexibleTaskItem): string {
  return item.source.app === 'manual' ? 'Manual' : item.source.app;
}

export function TasksTab({
  today,
  selectedDateIso,
  items,
  plansByDate,
  onOpenAddTask,
  onOpenEditItem,
  onOpenDelay,
  onSaveItem,
  onGeneratePlan,
  onSetTaskOutcome,
}: TasksTabProps) {
  const [group, setGroup] = useState<TaskGroup>('Pending');
  const [sourceFilter, setSourceFilter] = useState<string>('All');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('All');

  const tasks = items.filter(
    (item): item is FlexibleTaskItem => item.kind === 'flexible_task'
  );
  const sources = ['All', ...new Set(tasks.map(sourceLabel))];

  const latestPlanFor = (dateIso: string): DayPlan | null => {
    const revs = plansByDate[dateIso] ?? [];
    return revs.length > 0 ? revs[revs.length - 1] : null;
  };

  const rows = tasks
    .map((task) => {
      const plan = latestPlanFor(task.date);
      const summary = deriveTaskSummaryState(task, plan);
      return { task, plan, summary };
    })
    .filter(({ task, summary }) => {
      const inGroup =
        group === 'Completed'
          ? summary.status === 'completed'
          : summary.status !== 'completed' &&
            (statusFilter === 'skipped' || summary.status !== 'skipped');
      const matchesStatus =
        statusFilter === 'All' || summary.status === statusFilter;
      const matchesSource =
        sourceFilter === 'All' || sourceLabel(task) === sourceFilter;
      return inGroup && matchesStatus && matchesSource;
    });

  return (
    <>
      <div className="intro">
        <h1>Tasks</h1>
      </div>

      <div className="row">
        <div className="wrap">
          {(['Pending', 'Completed'] as const).map((tabGroup) => (
            <button
              key={tabGroup}
              type="button"
              aria-pressed={group === tabGroup}
              onClick={() => {
                setGroup(tabGroup);
                setStatusFilter('All');
              }}
            >
              {tabGroup}
            </button>
          ))}
        </div>

        <button
          type="button"
          className="primary"
          onClick={(e) => onOpenAddTask(selectedDateIso, e.currentTarget)}
        >
          + Add task
        </button>
      </div>

      <div className="section">
        <div className="two">
          <label>
            Source
            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
            >
              {sources.map((src) => (
                <option key={src} value={src}>
                  {src}
                </option>
              ))}
            </select>
          </label>

          <label>
            Status
            <select
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as StatusFilter)
              }
            >
              <option value="All">All</option>
              {Object.entries(STATUS_LABELS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {rows.length > 0 ? (
          rows.map(({ task, plan, summary }) => {
            const hasBlocksInPlan =
              plan !== null &&
              plan.blocks.some(
                (b) => b.kind === 'task' && b.sourceItemId === task.id
              );
            const isOpen =
              summary.status !== 'completed' && summary.status !== 'skipped';

            return (
              <article key={task.id} className="card stack">
                <div className="row">
                  <div>
                    <h3>{task.title}</h3>
                    <p className="meta">
                      {sourceLabel(task)} · {task.durationMinutes} min ·{' '}
                      {task.priority} priority
                    </p>
                    <p className="meta">
                      {formatHubDayLabel(task.date, today)} ·{' '}
                      {task.deadline
                        ? `Due ${formatClock12Hour(task.deadline)}`
                        : 'No deadline'}
                      {summary.progressLabel ? ` · ${summary.progressLabel}` : ''}
                    </p>
                  </div>
                  <span className="chip">{STATUS_LABELS[summary.status]}</span>
                </div>

                <div className="row">
                  <label className="check">
                    Allow splitting across blocks
                    <input
                      type="checkbox"
                      checked={task.allowSplit}
                      onChange={(e) =>
                        void onSaveItem({
                          ...task,
                          allowSplit: e.target.checked,
                          updatedAt: new Date().toISOString(),
                        })
                      }
                    />
                  </label>
                  <button
                    type="button"
                    onClick={(e) => onOpenEditItem(task, e.currentTarget)}
                  >
                    Edit
                  </button>
                </div>

                <div className="wrap">
                  {hasBlocksInPlan ? (
                    isOpen ? (
                      <>
                        <button
                          type="button"
                          className="primary"
                          onClick={() =>
                            void onSetTaskOutcome(
                              task.date,
                              task.id,
                              'completed'
                            )
                          }
                        >
                          Complete
                        </button>
                        {summary.primaryPlannedBlockId && (
                          <button
                            type="button"
                            onClick={(e) =>
                              onOpenDelay(task.date, e.currentTarget)
                            }
                          >
                            Delay
                          </button>
                        )}
                        <button
                          type="button"
                          className="quiet"
                          onClick={() =>
                            void onSetTaskOutcome(task.date, task.id, 'skipped')
                          }
                        >
                          Skip
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          void onSetTaskOutcome(task.date, task.id, 'planned')
                        }
                      >
                        Reopen
                      </button>
                    )
                  ) : (
                    <button
                      type="button"
                      onClick={() => void onGeneratePlan(task.date)}
                    >
                      Generate plan
                    </button>
                  )}
                </div>
              </article>
            );
          })
        ) : (
          <div className="empty">No tasks match these filters.</div>
        )}
      </div>
    </>
  );
}
