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
- Set a typical service time (1–180 minutes) for each visit type; estimates add the durations of people ahead in line.
- Start a visit, mark it done, or remove a person from the line.
- Pause a waiting or active visit and resume it at the end of the line.
- Open an anonymous customer queue view in another tab. Local-only mode refreshes across tabs in the same browser.
- Enable live sharing to create a private customer link. When hosted with the Node server, the customer page polls shared queue state every two seconds so it can run on another device.
- Load a clearly labeled sample queue to explore the controls.
- Reset the shift. The queue automatically starts fresh on a new calendar day.

## Privacy and limits

Names and visit-type labels stay in the front-desk browser and are not sent to the server. Shared records contain a random queue ID, status, per-visit duration, active-service start time, and served count. Admin and customer links use separate 256-bit bearer tokens; only token hashes are stored. The admin token remains in that desk browser's local storage. The public customer link reveals anonymous positions and estimates to anyone who has the link. It expires after 24 hours without a desk update. The server rejects cross-origin writes, bounds payload sizes and queue lengths, and only serves an explicit list of static files.

This is a challenge prototype, not a medical or customer record system. Do not enter names, contact information, health information, or other sensitive details. The JSON store has no managed backup, audit log, account recovery, or multi-admin conflict resolution. Use HTTPS for hosted deployments. A persistent disk is needed for queue data to survive restarts; the included Render blueprint uses a paid web service and disk. Render's free web services cannot attach persistent disks and lose local files on restarts or spin-downs ([Render free service limits](https://render.com/docs/free), [persistent disks](https://render.com/docs/disks)).

## Project stages

Waits are estimates based on typical durations and do not account for appointments, breaks, staffing capacity, or changes in actual visit length. Before using it with a real desk, talk with staff and visitors about what they need, observe a normal busy period, validate the estimates with real service times, and review access and retention needs. Record real evidence and decisions in `docs/evidence-pack.md`; do not fill in feedback that has not been collected.

## Hosted deployment

`render.yaml` describes a single Node service with a 1 GB persistent disk. Connect the repository to Render and deploy the Blueprint to get one HTTPS origin for both the UI and API. The service and disk may incur charges; check the current Render plan before creating it. GitHub Pages can host only the static UI and cannot provide this app's authenticated shared API or durable data store.
