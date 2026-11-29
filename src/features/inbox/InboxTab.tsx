import { formatHubDayLabel, formatClock12Hour } from '../today/timelineHelpers.ts';
import type { InboxDraft } from './parseInboxMessage.ts';

interface InboxTabProps {
  today: Date;
  drafts: InboxDraft[];
  onOpenPaste: (opener?: HTMLElement | null) => void;
  onConfirmDraft: (draft: InboxDraft, opener?: HTMLElement | null) => Promise<void>;
  onEditDraft: (draft: InboxDraft, opener?: HTMLElement | null) => void;
  onScheduleDraft: (draft: InboxDraft, opener?: HTMLElement | null) => void;
  onDismissDraft: (draftId: string) => void;
}

export function InboxTab({
  today,
  drafts,
  onOpenPaste,
  onConfirmDraft,
  onEditDraft,
  onScheduleDraft,
  onDismissDraft,
}: InboxTabProps) {
  return (
    <>
      <div className="intro">
        <h1>Inbox</h1>
        <p className="meta">Review details before adding anything to your plan.</p>
      </div>

      <button
        type="button"
        className="primary"
        onClick={(e) => onOpenPaste(e.currentTarget)}
      >
        + Paste a message
      </button>

      <div className="section">
        {drafts.length > 0 ? (
          drafts.map((draft) => {
            const timeClock =
              draft.kind === 'fixed_event' ? draft.startTime : draft.deadline;
            const timeLabel = timeClock
              ? formatClock12Hour(timeClock)
              : 'Time needed';

            return (
              <article key={draft.id} className="card stack">
                <div>
                  <p className="kicker">{draft.sourceLabel}</p>
                  <h3>{draft.title}</h3>
                  <p className="meta">
                    {draft.kind === 'fixed_event'
                      ? 'Fixed event · '
                      : 'Flexible task · '}
                    {formatHubDayLabel(draft.date, today)} {timeLabel} ·{' '}
                    {draft.durationMinutes} min
                  </p>
                  {draft.rawText && (
                    <details>
                      <summary>Original message</summary>
                      <p>{draft.rawText}</p>
                    </details>
                  )}
                </div>

                <div className="wrap">
                  <button
                    type="button"
                    className="primary"
                    onClick={(e) => void onConfirmDraft(draft, e.currentTarget)}
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    onClick={(e) => onEditDraft(draft, e.currentTarget)}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={(e) => onScheduleDraft(draft, e.currentTarget)}
                  >
                    Schedule
                  </button>
                  <button
                    type="button"
                    className="quiet"
                    onClick={() => onDismissDraft(draft.id)}
                  >
                    Dismiss
                  </button>
                </div>
              </article>
            );
          })
        ) : (
          <div className="empty">
            <h2>No items to review</h2>
            <p>Paste a message to extract a task or event.</p>
          </div>
        )}

        <div className="card">
          <h3>No connections yet</h3>
          <p className="meta">Calendar, email and app imports are coming later.</p>
        </div>
      </div>
    </>
  );
}
