export type HubIconName =
  | 'today'
  | 'schedule'
  | 'inbox'
  | 'tasks'
  | 'settings'
  | 'sun'
  | 'moon'
  | 'clock'
  | 'check';

export function HubIcon({ name }: { name: HubIconName }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {name === 'today' && (
        <>
          <rect x="4" y="5" width="16" height="15" rx="3" />
          <path d="M4 10h16M9 3v4m6-4v4m-6 8h6" />
        </>
      )}
      {name === 'schedule' && (
        <>
          <rect x="3" y="4" width="18" height="16" rx="3" />
          <path d="M3 9h18M9 9v11m6-11v11" />
        </>
      )}
      {name === 'inbox' && (
        <path d="M4 10l3-5h10l3 5v9H4zm0 3h5l1 2h4l1-2h5" />
      )}
      {name === 'tasks' && (
        <>
          <rect x="4" y="4" width="16" height="16" rx="3" />
          <path d="m8 12 2 2 5-5" />
        </>
      )}
      {name === 'settings' && (
        <path d="M5 6h14M5 12h14M5 18h14M9 4v4m6 2v4m-4 2v4" />
      )}
      {name === 'sun' && (
        <>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2" />
        </>
      )}
      {name === 'moon' && (
        <path d="M20 15A8 8 0 0 1 9 4a8.5 8.5 0 1 0 11 11Z" />
      )}
      {name === 'clock' && (
        <>
          <circle cx="12" cy="12" r="8" />
          <path d="M12 7v5l3 2" />
        </>
      )}
      {name === 'check' && <path d="m5 12 4 4L19 6" />}
    </svg>
  );
}
