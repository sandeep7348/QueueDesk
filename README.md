# QueueDesk

A small front-desk queue tracker for an independent clinic, studio, or local service counter. Add arrivals, see the line, start and finish visits, and share a rough wait estimate based on the average service time you set.

## Run it

No install or account is required. Open `index.html` in a modern browser. The app works as a static page and stores the current day's queue in that browser's local storage.

## What it does

- Add someone with an optional first name or initials and a visit type.
- Set a typical service time (1–180 minutes) for each visit type; estimates add the durations of people ahead in line.
- Start a visit, mark it done, or remove a person from the line.
- Pause a waiting or active visit and resume it at the end of the line.
- Load a clearly labeled sample queue to explore the controls.
- Reset the shift. The queue automatically starts fresh on a new calendar day.

## Privacy and limits

Queue entries remain in local storage in the browser where they were entered. There is no login, sync, shared front desk, backup, or access control. Use initials or a queue number instead of sensitive details, and do not use this first version as a record system. Waits are estimates based on one configurable average and do not account for appointments, different service lengths, breaks, or staff capacity.

## Project stages

This is a first runnable MVP. Before using it with a real desk, talk with staff and visitors about what they need, observe a normal busy period, validate the estimate with real service times, and decide whether multiple devices and access controls are required. Record evidence and decisions in `docs/evidence-pack.md` as those stages happen.
