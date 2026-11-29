# DayWeave MVP Plan

DayWeave is a personal daily planner focused on realistic daily time-blocking, conflict visibility, and calm recovery when plans slip. Future companion apps (study, hackathons, internships, fitness, wardrobe, money, trips) will send versioned records into this core planner.

## Milestones

| Milestone | Scope | Weight | Status |
| --- | --- | --- | --- |
| 1. Foundation | React + TypeScript + Vite workspace, app shell (`src/app`), Today screen (`src/features/today`) with Previous day / Today / Next day controls, responsive timeline + secondary layout, reusable CSS design tokens (`src/styles`), README, and plan doc. | 15% | Complete |
| 2. Inputs and Routines | Sleep window (including overnight awake window), recurring routine blocks with toggle, break & transition buffer settings, Today Fixed Event & Flexible Task CRUD, validation, and version 1 `localStorage` persistence (`src/planner`). | 20% | Complete |
| 3. Schedule Generation | Pure TypeScript daily timeline scheduler (`src/planner/scheduler.ts`), `PlannerDocument` v2 with `v1` migration and `DayPlan` revision history (`src/planner/storage.ts`), Today chronological timeline, `Conflicts`, `Doesn't Fit`, and regeneration detection. | 25% | Complete |
| 4. Completion and Delay Recovery | `Mark complete` / `Skip` actions with distinct persisted badges, split-task partial progress, outcome-preserving regeneration, `Running late` delay recovery preview/apply/cancel with stale invalidation, and `Schedule History` (`Rescheduled` placements + revision snapshots). | 25% | Complete |
| 5. MVP Verification and Backup | Dated JSON backup export, validated preview/confirm restore with legacy `v1` migration (`src/planner/backup.ts`), `Data & Backup` settings UI, `README` storage/backup/`source` docs, unit tests, and build verification. | 15% | In verification |

**Total:** 100%
