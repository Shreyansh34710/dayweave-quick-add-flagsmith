# DayWeave Quick Add — Toggle Wars

DayWeave is an existing local-first daily planner for tasks, routines, time blocks, and recovery when plans change. This hackathon experiment extends its existing **Tasks → Add task** form; it does not replace the planner or its validation, scheduling, or local save flow.

## Problem and hypothesis

Starting a task can require more typing than a user wants to do. We hypothesize that offering editable task presets will increase the proportion of people who save a valid task on their first exposed add-task attempt compared with manual entry alone. This is a hypothesis, not a demonstrated result.

## Experiment

- Flag: `task_entry_mode` in the Flagsmith **Development** environment.
- Control `manual`: the normal editable task form.
- Treatment `presets`: the same form plus optional DSA practice (30 min), DBMS revision (25 min), and Project work (45 min) buttons. Title and duration remain editable.
- The running experiment, **DayWeave Quick Add Presets**, enrolls 100% of eligible identities with a 50/50 split between control and treatment, as reported by the project owner.
- Conversion metric: `first_task_saved`, after a valid task is successfully persisted during the first exposed form attempt. Invalid inputs can be corrected; closing or refreshing ends the attempt. Duplicate submissions are guarded.

The browser stores an anonymous ID locally for assignment and event attribution. The app waits briefly for assignment and falls back to the manual form without experiment events if assignment fails or times out. An assigned variant stays fixed for the sheet. Exposure is recorded after the assigned form renders. Task titles and planner content are not passed to Flagsmith event calls. Planner data remains in browser local storage (`dayweave.planner.v2`), scoped to the browser profile and origin; use the app's backup feature if you need to move it.

## Flagsmith setup

In the Development environment, create the `task_entry_mode` multivariate flag with string values and variant keys `manual` and `presets`. Connect an experimentation warehouse, create a metric for the exact event name `first_task_saved`, and create and start an experiment on that flag with 100% enrollment and a 50/50 split. Copy the **client-side** Development environment key from Environment Settings → SDK Keys. The client-side key is embedded in browser code and is not a server-side secret; do not use an admin or server-side key.

## Local setup

Requires Node.js 22+ and npm.

```sh
npm ci
cp .env.example .env.local
# Set VITE_FLAGSMITH_ENVIRONMENT_ID in .env.local to your client-side Development key.
npm run dev
```

Run `npm test`, `npm run typecheck`, and `npm run build` for local checks. Do not commit `.env.local`, exported planner backups, browser profiles, or other personal data.

## Deployment

The app is a Vite static build: use `npm run build` and publish `dist`. For Vercel, import this repository as a Vite project, add `VITE_FLAGSMITH_ENVIRONMENT_ID` with the Development client-side key in project environment variables, and deploy. A deployed origin has its own browser local storage, separate from localhost. Check that the deployment is publicly accessible to judges before sharing its URL.

## Evidence and limitations

The project owner reports that the running Flagsmith dashboard shows two enrolled identities: one control and one presets. Control has zero conversions (0% occurrence); presets has one conversion (100% occurrence). This is one identity per variant: it is not statistically significant and does not establish that presets win. The project owner also reports that a preset task survived refresh in the browser where it was saved.

The local Node suite covers planner behavior and focused assignment timeout, cancellation, late response, and duplicate-save helpers. Typecheck and production build have passed locally. The dashboard and browser observations above are owner-reported, not independently rechecked during submission preparation. A deployed URL and deployed mobile journey are not yet verified.

Implementation entry points: `src/features/sheets/PlannerSheet.tsx`, `taskExperiment.ts`, and `taskAttempt.ts`. The original planner and its prior milestone history are documented in `docs/plan.md`.
