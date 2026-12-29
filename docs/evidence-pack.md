# QueueDesk evidence pack

Project: QueueDesk — anonymous queue tracking for small front desks

## Lifecycle evidence

| Stage | Evidence and current status |
| --- | --- |
| Understand | **Not complete.** No staff or customer interviews have been conducted. Use the prompts in [field-test.md](field-test.md) and add dated, consented notes before claiming user validation. |
| Plan | **Initial plan recorded.** Walk-in queue order, estimated waits, and an optional read-only customer view are in scope. Names and health information are excluded from shared storage. See the README for limits. |
| Design | **Implemented.** Separate admin and visitor bearer credentials, same-origin API, anonymous queue state, 24-hour idle expiry, visible estimate caveat, and responsive customer view. |
| Build | **Implemented.** Dependency-free Node server, static UI, JSON persistence, Render Blueprint, and public customer view are in the current repository worktree. |
| Test | **Automated checks passed.** `node --test` passed 7 tests. `test/server.test.js` uses two independent HTTP clients against one server and verifies that the visitor credential cannot write and that names and visit labels are not stored. `test/customer.test.js` verifies the customer page sends its bearer token and renders anonymous positions. This is not a physical two-device test. |
| Review | **Initial review complete.** Remaining risks include bearer-link forwarding, admin token storage in browser local storage, no real user feedback, no audit log or account recovery, and no database backup workflow. Do not use sensitive records. |
| Deploy | **Partial.** The existing GitHub Pages URL serves only static files and cannot run the shared API. `render.yaml` is ready for a same-origin Node deployment with durable disk, but it has not been provisioned. |
| Automate | **Configured.** `.github/workflows/test.yml` runs `node --test` on pushes and pull requests. The latest local run passed all 7 tests; the hosted workflow will report after the changes are pushed. |

## Feedback still to collect

No feedback from real desk staff or customers is recorded. Do not invent quotations or mark this stage done until interviews or observation happen. The [field test sheet](field-test.md) includes short prompts and a note format.

## Demo recording

No video has been recorded. Use the [demo script](demo-script.md) after the hosted backend is available, then add the recording URL and capture date here. The recording should show two different devices and must not include real customer information.

## Models and tools

- Model: GPT-6 (Codex session used for this implementation). Reasoning effort was not exposed in the session UI.
- Tools: repository file inspection and editing, Node.js built-in HTTP server, `node:test`, and browser verification of the static deployment.
- Do not add a model or tool to this list unless it was used for this project work.
