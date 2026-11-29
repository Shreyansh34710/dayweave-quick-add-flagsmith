import { HubIcon } from '../../app/icons.tsx';
import { computeBlockDurationMinutes } from '../../planner/scheduler.ts';
import type {
  DayPlan,
  PlannerItem,
  ScheduledBlock,
  ScheduledBlockStatus,
} from '../../planner/types.ts';
import {
  STATUS_LABELS,
  describeBlockPlacementReason,
  formatClock12Hour,
  formatCompactMonthDay,
} from './timelineHelpers.ts';

interface TimelineListProps {
  plan: DayPlan | null;
  items: PlannerItem[];
  editable?: boolean;
  onUpdateBlockStatus: (
    dateIso: string,
    blockId: string,
    status: ScheduledBlockStatus
  ) => Promise<boolean>;
  onEditItem: (item: PlannerItem) => void;
  onEditRoutine: () => void;
}

export function TimelineList({
  plan,
  items,
  editable = false,
  onUpdateBlockStatus,
  onEditItem,
  onEditRoutine,
}: TimelineListProps) {
  if (!plan || plan.blocks.length === 0) {
    return (
      <div className="empty">
        <p>Nothing on the timeline.</p>
      </div>
    );
  }

  const itemById = new Map(items.map((item) => [item.id, item]));
  const conflictingIds = new Set(plan.conflicts.flatMap((c) => c.blockIds));

  const kindLabel = (block: ScheduledBlock): string => {
    if (block.kind === 'fixed_event') return 'Fixed event';
    if (block.kind === 'routine') return 'Routine';
    if (block.kind === 'break') return 'Break';
    if (block.partIndex && block.partCount) {
      return `Flexible task (Part ${block.partIndex}/${block.partCount})`;
    }
    return 'Flexible task';
  };

  return (
    <div className="timeline">
      {plan.blocks.map((block) => {
        const hasConflict = conflictingIds.has(block.id);
        const isClosed =
          block.status === 'completed' || block.status === 'skipped';
        const duration = computeBlockDurationMinutes(block);
        const clockText = formatClock12Hour(block.startTime);
        const [clockNum, meridiem] = clockText.split(' ');
        const crossesMidnight = block.startDate !== plan.date;

        const tileClass = hasConflict
          ? 'tile conflict'
          : isClosed
            ? `tile ${block.status}`
            : block.kind === 'fixed_event' || block.kind === 'routine'
              ? 'tile fixed'
              : block.kind === 'break'
                ? 'tile buffer'
                : 'tile task';

        const sourceItem = block.sourceItemId
          ? itemById.get(block.sourceItemId) ?? null
          : null;
        const sourceTask =
          sourceItem && sourceItem.kind === 'flexible_task' ? sourceItem : null;
        const canRecordOutcome =
          block.kind === 'task' || block.kind === 'fixed_event';

        return (
          <article key={block.id} className="entry">
            <time dateTime={`${block.startDate}T${block.startTime}`}>
              {clockNum}
              {meridiem ? (
                <>
                  <br />
                  {meridiem}
                </>
              ) : null}
              {crossesMidnight ? (
                <>
                  <br />
                  <small>{formatCompactMonthDay(block.startDate)}</small>
                </>
              ) : null}
            </time>

            <div className={tileClass}>
              <div className="title-row">
                <h3>
                  {block.status === 'completed' ? (
                    <>
                      <HubIcon name="check" />{' '}
                    </>
                  ) : null}
                  {block.title}
                </h3>
                {(block.kind === 'task' || block.status !== 'planned') && (
                  <span className="chip">{STATUS_LABELS[block.status]}</span>
                )}
              </div>

              <div className="meta">
                {hasConflict ? '⚠ Overlap · ' : ''}
                {kindLabel(block)} · {duration} min
                {block.outsideAwakeWindow ? ' · Outside awake window' : ''}
              </div>

              {block.kind === 'task' && !editable && (
                <details>
                  <summary>Why here?</summary>
                  <p>{describeBlockPlacementReason(block, sourceTask, plan)}</p>
                </details>
              )}

              {(canRecordOutcome || editable) && (
                <div className="wrap tile-actions">
                  {canRecordOutcome &&
                    (block.status === 'planned' ? (
                      <>
                        <button
                          type="button"
                          className="quiet"
                          aria-label={`Mark complete: ${block.title}`}
                          onClick={() =>
                            void onUpdateBlockStatus(
                              plan.date,
                              block.id,
                              'completed'
                            )
                          }
                        >
                          Complete
                        </button>
                        <button
                          type="button"
                          className="quiet"
                          aria-label={`Skip: ${block.title}`}
                          onClick={() =>
                            void onUpdateBlockStatus(
                              plan.date,
                              block.id,
                              'skipped'
                            )
                          }
                        >
                          Skip
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="quiet"
                        aria-label={`Reset ${block.title} to planned`}
                        onClick={() =>
                          void onUpdateBlockStatus(
                            plan.date,
                            block.id,
                            'planned'
                          )
                        }
                      >
                        Undo
                      </button>
                    ))}

                  {editable &&
                    (block.kind === 'fixed_event' || block.kind === 'task') &&
                    sourceItem && (
                      <button
                        type="button"
                        className="quiet"
                        onClick={() => onEditItem(sourceItem)}
                      >
                        Edit or move
                      </button>
                    )}

                  {editable && block.kind === 'routine' && (
                    <button
                      type="button"
                      className="quiet"
                      onClick={onEditRoutine}
                    >
                      Edit routine
                    </button>
                  )}
                </div>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}
