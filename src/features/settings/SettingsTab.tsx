import { useRef, useState, type ChangeEvent } from 'react';
import {
  type BackupPreviewSummary,
  buildBackupFilename,
  parseAndValidateBackup,
  serializeBackup,
} from '../../planner/backup.ts';
import type { StorageSaveResult } from '../../planner/storage.ts';
import type { PlannerDocument, PlannerPreferences } from '../../planner/types.ts';
import { describeSleepWindow } from '../../planner/validation.ts';
import { formatClock12Hour } from '../today/timelineHelpers.ts';

interface SettingsTabProps {
  plannerDocument: PlannerDocument;
  preferences: PlannerPreferences;
  onOpenRoutine: (opener?: HTMLElement | null) => void;
  onRestoreDocument: (document: PlannerDocument) => Promise<StorageSaveResult>;
}

interface RestoreCandidate {
  fileName: string;
  summary: BackupPreviewSummary;
}

const COMING_LATER_CONNECTIONS = [
  'Calendar',
  'Email',
  'Study',
  'Hackathon',
  'Internship',
  'Fitness',
  'Wardrobe',
  'Money',
  'Trip',
];

function downloadBackupFile(document: PlannerDocument): string {
  const filename = buildBackupFilename();
  const json = serializeBackup(document);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = window.document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  window.document.body.appendChild(anchor);
  anchor.click();
  window.document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
  return filename;
}

export function SettingsTab({
  plannerDocument,
  preferences,
  onOpenRoutine,
  onRestoreDocument,
}: SettingsTabProps) {
  const [backupStatus, setBackupStatus] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [restoreCandidate, setRestoreCandidate] =
    useState<RestoreCandidate | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const sleepSummary = describeSleepWindow(
    preferences.wakeTime,
    preferences.sleepTime
  );
  const enabledRoutines = preferences.recurringBlocks.filter((b) => b.enabled);

  const handleExportBackup = () => {
    setBackupError(null);
    try {
      const filename = downloadBackupFile(plannerDocument);
      setBackupStatus(`Exported ${filename}.`);
    } catch (err) {
      setBackupStatus(null);
      setBackupError(
        err instanceof Error
          ? `Could not export backup: ${err.message}`
          : 'Could not export backup file.'
      );
    }
  };

  const handleBackupFileSelected = async (
    event: ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    setBackupStatus(null);
    setBackupError(null);

    if (!file) {
      setRestoreCandidate(null);
      return;
    }

    try {
      const rawText = await file.text();
      const result = parseAndValidateBackup(rawText);

      if (!result.ok) {
        setRestoreCandidate(null);
        setBackupError(result.error);
        if (fileInputRef.current) {
          fileInputRef.current.value = '';
        }
        return;
      }

      setRestoreCandidate({
        fileName: file.name,
        summary: result.summary,
      });
    } catch (err) {
      setRestoreCandidate(null);
      setBackupError(
        err instanceof Error
          ? `Could not read selected file: ${err.message}`
          : 'Could not read the selected backup file.'
      );
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleCancelRestore = () => {
    setRestoreCandidate(null);
    setBackupError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleConfirmRestore = async () => {
    if (!restoreCandidate) return;
    setBackupError(null);
    setBackupStatus(null);

    const result = await onRestoreDocument(restoreCandidate.summary.document);
    if (!result.ok) {
      setBackupError(result.error);
      return;
    }

    const restoredName = restoreCandidate.fileName;
    setRestoreCandidate(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    setBackupStatus(`Restored backup from "${restoredName}".`);
  };

  return (
    <>
      <div className="intro">
        <h1>Settings</h1>
      </div>

      <section className="section">
        <div className="row">
          <h2>Daily routine</h2>
          <button
            type="button"
            onClick={(e) => onOpenRoutine(e.currentTarget)}
          >
            Edit routine
          </button>
        </div>

        <div className="card stack">
          <p>
            Wake at <strong>{formatClock12Hour(preferences.wakeTime)}</strong> ·
            sleep at{' '}
            <strong>
              {formatClock12Hour(preferences.sleepTime)}
              {sleepSummary.isOvernight ? ' (next day)' : ''}
            </strong>
          </p>
          <p>
            {preferences.breakPreferences.everyMinutes} min focus ·{' '}
            {preferences.breakPreferences.durationMinutes} min break ·{' '}
            {preferences.transitionBufferMinutes} min transition buffer
          </p>
          <p className="meta">
            {enabledRoutines.length === 0
              ? 'No active recurring routine blocks.'
              : enabledRoutines
                  .map(
                    (b) =>
                      `${b.title} (${formatClock12Hour(b.startTime)}–${formatClock12Hour(b.endTime)})`
                  )
                  .join(' · ')}
          </p>
        </div>
      </section>

      <section className="section">
        <h2>Connections</h2>
        <p className="meta">No connections yet.</p>
        <div className="card stack">
          {COMING_LATER_CONNECTIONS.map((name) => (
            <div key={name} className="row">
              <span>{name}</span>
              <span className="meta">Coming later</span>
            </div>
          ))}
        </div>
      </section>

      <section className="section" aria-labelledby="data-backup-heading">
        <div>
          <h2 id="data-backup-heading">Data &amp; Backup</h2>
          <p className="meta">
            Stored locally for this browser profile and site address.
          </p>
        </div>

        {backupError && (
          <div className="alert" role="alert">
            {backupError}
          </div>
        )}

        {backupStatus && (
          <div className="change" role="status" aria-live="polite">
            {backupStatus}
          </div>
        )}

        <div className="card stack">
          <div className="stack">
            <div>
              <h3>Export backup</h3>
              <p className="meta">
                Dated JSON with preferences, items, revisions, outcomes, and
                recovery history.
              </p>
            </div>
            <div className="wrap">
              <button
                type="button"
                className="primary"
                onClick={handleExportBackup}
              >
                Export Backup
              </button>
            </div>
          </div>

          <label htmlFor="restore-backup-input">
            Restore backup (.json)
            <input
              ref={fileInputRef}
              id="restore-backup-input"
              type="file"
              accept=".json,application/json"
              className="file-input"
              onChange={(e) => void handleBackupFileSelected(e)}
            />
          </label>
        </div>

        {restoreCandidate && (
          <div
            className="card stack"
            role="region"
            aria-labelledby="restore-preview-heading"
          >
            <div className="alert" role="note">
              Restoring <code>{restoreCandidate.fileName}</code> replaces your
              current planner data.
            </div>

            <h3 id="restore-preview-heading">Backup Preview</h3>

            <dl className="preview-dl">
              <div className="preview-dl-row">
                <dt>Format</dt>
                <dd>{restoreCandidate.summary.formatLabel}</dd>
              </div>
              <div className="preview-dl-row">
                <dt>Time zone</dt>
                <dd>{restoreCandidate.summary.timeZone}</dd>
              </div>
              <div className="preview-dl-row">
                <dt>Items</dt>
                <dd>
                  {restoreCandidate.summary.itemCount} (
                  {restoreCandidate.summary.fixedEventCount} events,{' '}
                  {restoreCandidate.summary.flexibleTaskCount} tasks)
                </dd>
              </div>
              <div className="preview-dl-row">
                <dt>Revisions</dt>
                <dd>
                  {restoreCandidate.summary.revisionCount} across{' '}
                  {restoreCandidate.summary.dateCount}{' '}
                  {restoreCandidate.summary.dateCount === 1 ? 'date' : 'dates'}
                </dd>
              </div>
              <div className="preview-dl-row">
                <dt>Outcomes</dt>
                <dd>
                  {restoreCandidate.summary.completedBlockCount} completed ·{' '}
                  {restoreCandidate.summary.skippedBlockCount} skipped ·{' '}
                  {restoreCandidate.summary.rescheduledBlockCount} rescheduled
                </dd>
              </div>
            </dl>

            <div className="wrap">
              <button
                type="button"
                className="primary"
                onClick={() => void handleConfirmRestore()}
              >
                Confirm Restore
              </button>
              <button type="button" onClick={handleExportBackup}>
                Export Current Data First
              </button>
              <button
                type="button"
                className="quiet"
                onClick={handleCancelRestore}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>
    </>
  );
}
