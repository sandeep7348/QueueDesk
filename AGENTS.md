# QueueDesk project guidance

- Keep the app dependency-free and runnable as a static page. The owner has asked for an optional Node backend for cross-device sharing.
- Keep patient/customer names, health details, and visit-type labels out of remote storage and logs. Shared queue state may contain anonymous IDs, statuses, durations, start times, and served counts only.
- Keep public customer links read-only, time-limited, and revocable. Store only their token hashes on the server.
- Staff accounts use scrypt password hashes and HttpOnly same-site session cookies. Store the staff email needed for account management, but never store raw passwords, session tokens, invitation tokens, or setup secrets.
- Staff and customer feedback must remain structured aggregate counts, with no free-text comments or customer identity.
- Completed-duration samples stay in each front-desk browser and must exclude demo visits and entries whose visit type is unknown locally.
- Wait-accuracy samples stay in each front-desk browser, compare arrival-time prediction with actual service start, and must exclude demo visits and entries without a local prediction.
- Preserve the local-only mode when the backend is unavailable, and make sync errors visible to desk staff.
- Use the same origin for the UI and API, enforce HTTPS when hosted, and do not deploy a shared backend to an ephemeral filesystem.
- Make wait estimates transparent and label them as estimates.
- Preserve keyboard access, visible focus, and responsive layouts.
- Keep edits scoped to this project. Do not modify the neighboring ShopLedger project.
- When changing queue calculations, verify empty, active-service, and multiple-waiting-person cases.
- Paused people must stay visible, stay out of wait estimates, and rejoin at the end of the line when resumed.
- Check-in open/closed state must sync with shared queues; closing blocks only new arrivals and never hides or cancels existing visits.
- Staff-side shared-queue refresh must skip in-flight local writes and must not overwrite edits made while a refresh request is pending.
- Update the README when run steps or data handling changes.
- Test the API with independent clients and verify that visitor credentials cannot write queue state.
