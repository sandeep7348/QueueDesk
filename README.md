# QueueDesk

A small front-desk queue tracker for an independent clinic, studio, or local service counter. Add arrivals, see the line, start and finish visits, and share a rough wait estimate based on the average service time you set.

## Run it

For the local-only mode, open `index.html` in a modern browser. Queue data stays in that browser's local storage.

For cross-device sharing, run the built-in Node server (Node 18 or newer; no install):

```sh
node server.js
```

Open `http://localhost:3000`. The server hosts the app and API on the same origin. It stores anonymous shared queue snapshots in `data/queues.json`; set `QUEUEDESK_DATA_FILE` to choose another path. That data file is ignored by Git.

## What it does

- Add someone with an optional first name or initials and a visit type.
- Close check-ins at the end of a shift while continuing to serve the existing line. The shared customer page shows that new arrivals are not being accepted.
- Set a service-time estimate (1–180 minutes) for each visit type; after three real completed visits on that browser, the estimate is refined using the last 30 locally measured durations for that type. Demo visits and remote entries with unknown visit type are skipped. This learning is per browser, not shared between staff devices.
- Review average absolute wait error by visit type. QueueDesk compares the wait predicted when a local arrival is added (or resumes) with the time staff actually start serving them. Only locally tracked, non-demo visits count; the last 30 samples stay in that browser.
- Download a privacy-safe end-of-day CSV with this browser’s arrivals, completed visits, and average actual wait and estimate error by visit type. It contains no names and is not a cross-device total.
- Start a visit, mark it done, or remove a person from the line.
- Pause a waiting or active visit and resume it at the end of the line.
- Open an anonymous customer queue view in another tab. Local-only mode refreshes across tabs in the same browser.
- Sign in with a staff account to sync an anonymous queue across devices. The customer page polls shared queue state every two seconds.
- Open staff sessions refresh shared queue changes from other staff devices every two seconds. Local edits take priority while they are being saved; simultaneous edits from multiple staff remain last-write-wins.
- Owners can create expiring staff invitations, revoke staff access, and rotate the customer link to invalidate the previous one.
- Staff can submit an anonymous workflow signal; customers can say whether an estimate was close. The owner sees aggregate counts only.
- Load a clearly labeled sample queue to explore the controls.
- Reset the shift. The queue automatically starts fresh on a new calendar day.

## Privacy and limits

Customer names and visit-type labels stay in each front-desk browser and are not sent to the server. The JSON store contains anonymous queue state, staff email addresses, salted scrypt password hashes, hashed invitation and session tokens, and aggregate feedback counts. Staff sessions use HttpOnly, SameSite cookies; the owner supplies a one-time `QUEUEDESK_SETUP_SECRET` to bootstrap the first account. Owners invite staff and can revoke access, which ends that staff member's sessions. Only owners can rotate a customer link. The customer link reveals anonymous positions and estimates to anyone holding it and expires after 24 hours without a desk update. The server bounds payload sizes and queue lengths and only serves an explicit list of static files. Duration learning, wait-accuracy samples, daily summary counts, and the CSV export stay in the staff browser and contain no customer names or comments.

This is a challenge prototype, not a medical or customer record system. Do not enter names, contact information, health information, or other sensitive details. The JSON store has no managed backup, audit log, account recovery, or multi-admin conflict resolution. Use HTTPS for hosted deployments. The included Render Blueprint uses a free Node web service without persistent storage. It can sleep or restart and lose account and queue data; use it for demos only ([Render free service limits](https://render.com/docs/free)).

## Project stages

Waits are estimates based on typical durations and do not account for appointments, breaks, staffing capacity, or changes in actual visit length. Before using it with a real desk, talk with staff and visitors about what they need, observe a normal busy period, validate the estimates with real service times, and review access and retention needs. See [the project plan](docs/plan.md), [design decisions](docs/design-decisions.md), and [evidence pack](docs/evidence-pack.md). Do not fill in feedback that has not been collected.

## Hosted deployment

`render.yaml` describes a free Node service for a short challenge demo. Connect the repository to Render, set a strong `QUEUEDESK_SETUP_SECRET` in the service environment, and deploy the Blueprint to get one HTTPS origin for both the UI and API. After the first owner setup, remove the setup secret. The free service sleeps after inactivity and has ephemeral storage; a restart can erase the owner account, staff, queues, and feedback. Treat this as a demo only. For durable use, choose a host and storage plan that persists the data file. GitHub Pages can host only the static UI and cannot provide this app's authenticated shared API.
