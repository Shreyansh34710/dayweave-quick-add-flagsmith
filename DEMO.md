# Demo script (about 2 minutes 30 seconds)

Use test-only task text, hide environment keys and personal planner data, and avoid clearing a browser profile that contains useful data.

- **0:00–0:25 — Problem.** “DayWeave is an existing local-first daily planner. Quick Add tests whether editable presets make it easier to save a first task.”
- **0:25–1:10 — App.** Open Tasks → Add task. Show the assigned form. In the presets variant, select a preset, edit its title or duration, and save. In the manual variant, enter a task normally. If both assigned variants are already available in separate test browser profiles, show each; do not promise a particular assignment in a new profile.
- **1:10–1:30 — Persistence.** Refresh the same browser and show the saved test task in Tasks.
- **1:30–2:10 — Flagsmith.** Show the running “DayWeave Quick Add Presets” experiment, `task_entry_mode`, 100% rollout, the 50/50 control/presets split, and `first_task_saved` metric. Avoid displaying keys or unrelated account data.
- **2:10–2:30 — Evidence and limitation.** “At this snapshot, one identity was enrolled in each variant. Control had zero conversions; presets had one. That is far too little data to claim significance or a winner.” If the dashboard changed, report its current counts instead.
