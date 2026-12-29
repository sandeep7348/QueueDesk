# QueueDesk project guidance

- Keep the app dependency-free and runnable as a static page unless the owner asks for a backend.
- Keep queue data local to the browser. Do not add names, health details, or other sensitive data to logs or remote services.
- Make wait estimates transparent and label them as estimates.
- Preserve keyboard access, visible focus, and responsive layouts.
- Keep edits scoped to this project. Do not modify the neighboring ShopLedger project.
- When changing queue calculations, verify empty, active-service, and multiple-waiting-person cases.
- Paused people must stay visible, stay out of wait estimates, and rejoin at the end of the line when resumed.
- Update the README when run steps or data handling changes.
