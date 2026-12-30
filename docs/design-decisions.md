# QueueDesk design decisions

This records the reasoning visible in the implementation. It is not a substitute for user interviews.

| Decision | Reason | Cost or limit |
| --- | --- | --- |
| Keep a local-only mode | A desk can try the workflow without an account, server, or install. | Local queues and metrics do not follow staff to another device. |
| Keep customer names and visit types in the front-desk browser | A public queue only needs anonymous position, duration, service state, and aggregate count. | A different staff device cannot recover those local labels. |
| Use an authenticated same-origin API for shared staff state | It avoids third-party data services and separates staff sessions from customer bearer links. | The JSON file needs persistent hosting and backup before real use. |
| Keep customer links read-only, expiring, and replaceable by the owner | Someone can check status without getting a staff account; the owner can revoke a link. | Anyone who receives the bearer link can read the anonymous queue until it expires or is rotated. |
| Close check-ins separately from finishing the line | Closing should stop arrivals without cancelling visits already waiting or in service. | Staff must remember to reopen check-ins for the next shift. |
| Poll shared state every two seconds | It keeps customer and signed-in staff views simple without a WebSocket service. | It creates periodic requests and does not resolve simultaneous edits. |
| Protect a local edit from a response already in flight | A delayed refresh must not replace a newer action made on the same browser. | Updates that genuinely happen at the same time on separate devices remain last-write-wins. |
| Learn duration and wait accuracy in local storage | The prototype can improve estimates without persisting visit histories on the server. | Samples are per-browser, capped, and not a statistically validated model. |
| Keep the app dependency-free | It remains easy to inspect and run with Node's built-in modules. | Some conveniences, including a database and realtime transport, are not included. |

## Architecture map

- `index.html` and `app.js`: staff workflow, local state, estimation, polling, and writes.
- `customer.html` and `customer.js`: anonymous read-only status and feedback.
- `staff.html` and `staff.js`: sign-in and owner/staff access tasks.
- `server.js`: same-origin HTTP API, authentication, authorization, validation, and static allowlist.
- `data/queues.json`: server-side anonymous shared queue and account data when configured; it is ignored by Git.
- `test/`: Node built-in tests for browser logic and API behavior.

## Security/privacy boundary

Server snapshots intentionally contain anonymous IDs, status, duration, start/elapsed time, and served count. Customer names and visit-type labels stay in each staff browser. The customer token grants read access, not updates. The hosted free service is only suitable for synthetic demos because its file storage is not durable.
