# QueueDesk project guidance

- Keep the app dependency-free and runnable as a static page. The owner has asked for an optional Node backend for cross-device sharing.
- Keep names, health details, and other sensitive data out of remote storage and logs. Shared server state may contain anonymous queue IDs, statuses, durations, start times, and served counts only.
- Keep public customer links read-only, time-limited, and separate from the front-desk admin token. Store only token hashes on the server.
- Preserve the local-only mode when the backend is unavailable, and make sync errors visible to desk staff.
- Use the same origin for the UI and API, enforce HTTPS when hosted, and do not deploy a shared backend to an ephemeral filesystem.
- Make wait estimates transparent and label them as estimates.
- Preserve keyboard access, visible focus, and responsive layouts.
- Keep edits scoped to this project. Do not modify the neighboring ShopLedger project.
- When changing queue calculations, verify empty, active-service, and multiple-waiting-person cases.
- Paused people must stay visible, stay out of wait estimates, and rejoin at the end of the line when resumed.
- Update the README when run steps or data handling changes.
- Test the API with independent clients and verify that visitor credentials cannot write queue state.
