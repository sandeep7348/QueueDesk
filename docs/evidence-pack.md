# QueueDesk evidence pack

Project: QueueDesk — anonymous queue tracking for small front desks

## Lifecycle evidence

| Stage | Evidence and current status |
| --- | --- |
| Understand | **Not complete.** No staff or customer interviews have been conducted. Use the prompts in [field-test.md](field-test.md) and add dated, consented notes before claiming user validation. |
| Plan | **Initial plan recorded.** Walk-in queue order, estimated waits, and an optional read-only customer view are in scope. Names and health information are excluded from shared storage. See the README for limits. |
| Design | **Implemented.** Staff owner/staff roles, expiring invitations, cookie sessions, anonymous public links with owner rotation, structured feedback, anonymous shared state, and visible estimate caveats. |
| Build | **Implemented in the worktree.** Dependency-free Node server, staff access page, feedback controls, local service-duration learning, wait-accuracy report, anonymous daily CSV export, open/closed check-ins, live staff-side shared-queue refresh, JSON persistence, and Render Blueprint. |
| Test | **Automated checks passed locally.** `node --test` passed 15 tests. `test/server.test.js` verifies owner setup, staff invitation and revocation, role checks, link rotation, aggregate feedback, visitor write protection, and shared check-in state validation. App/customer tests cover duration learning, wait accuracy, CSV privacy, closed check-ins, staff refresh, and protection for edits made during a pending refresh. The owner reports separate-device testing is complete; detailed steps/results are not documented. |
| Review | **Initial review complete.** Customer links remain bearer credentials and can be forwarded until rotated or expired. No audit log, account recovery, managed backup, or multi-admin conflict resolution exists. Duration and wait-accuracy samples stay local and do not synchronize across staff browsers. Do not use sensitive records. |
| Deploy | **Live demo deployed.** [QueueDesk](https://queuedesk-6yzs.onrender.com) runs on Render's free Node service. The health endpoint returned `{"ok":true}`; owner setup and authenticated front-desk access worked, and a synthetic shared queue was created and cleared. The project owner reports that separate-device testing is complete; the detailed steps and result have not yet been recorded here. Free storage is ephemeral and may reset on restart or sleep, so this deployment is for demos only. |
| Automate | **Configured.** `.github/workflows/test.yml` runs `node --test` on pushes and pull requests. The latest local run passed all 15 tests; the hosted workflow reports after these changes are pushed. |

## Feedback still to collect

The product now has anonymous customer wait-estimate ratings and staff workflow signals. No real feedback from desk staff or customers has been collected yet. These controls do not replace interviews or observation. Do not invent quotations or mark user validation done until a real session happens. The [field test sheet](field-test.md) includes short prompts and a note format.

## Demo recording

No video has been recorded. Use the [demo script](demo-script.md) with the live backend, then add the recording URL and capture date here. The recording should show two different devices and must not include real customer information. A real recording cannot be claimed from automated tests.

## Models and tools

- Model: GPT-6 (Codex session used for this implementation). Reasoning effort was not exposed in the session UI.
- Tools: repository file inspection and editing, Node.js built-in HTTP server, `node:test`, and browser verification of the static deployment.
- Do not add a model or tool to this list unless it was used for this project work.

## AI-generated review

See [Codex review](codex-review.md). It is an AI-generated implementation assessment, not independent human review or user-feedback evidence.
