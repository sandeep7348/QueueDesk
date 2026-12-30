# QueueDesk evidence pack

Project: QueueDesk — anonymous queue tracking for small front desks

## Lifecycle evidence

| Stage | Evidence and current status |
| --- | --- |
| Understand | **Not complete.** No staff or customer interviews have been conducted. Use the prompts in [field-test.md](field-test.md) and add dated, consented notes before claiming user validation. |
| Plan | **Recorded.** [Project plan](plan.md) states the problem, user groups, scope, acceptance checks, exclusions, and risks. Its success checks are targets, not user findings. |
| Design | **Recorded and implemented.** [Design decisions](design-decisions.md) explains local-first behavior, privacy boundaries, shared links, polling, and known limits. The code includes owner/staff roles, expiring invitations, cookie sessions, and link replacement. |
| Build | **Implemented in the worktree.** Dependency-free Node server, staff access page, feedback controls, local service-duration learning, wait-accuracy report, anonymous daily CSV export, open/closed check-ins, live staff-side shared-queue refresh, JSON persistence, and Render Blueprint. |
| Test | **Automated checks passed locally.** `node --test` passed 15 tests. `test/server.test.js` verifies owner setup, staff invitation and revocation, role checks, link rotation, aggregate feedback, visitor write protection, and shared check-in state validation. App/customer tests cover duration learning, wait accuracy, CSV privacy, closed check-ins, staff refresh, and protection for edits made during a pending refresh. The owner reports separate-device testing is complete; detailed steps/results are not documented. |
| Review | **Initial review complete.** Customer links remain bearer credentials and can be forwarded until rotated or expired. No audit log, account recovery, managed backup, or multi-admin conflict resolution exists. Duration and wait-accuracy samples stay local and do not synchronize across staff browsers. Do not use sensitive records. |
| Deploy | **Demo URL exists; latest commit not verified on host.** [QueueDesk](https://queuedesk-6yzs.onrender.com) is configured on Render's free Node service. Earlier checks verified owner setup, staff access, and a synthetic queue. Commit `537736f` adds staff polling; its current hosted deployment and two-device result still need confirmation. Free storage is ephemeral and may reset on restart or sleep. |
| Automate | **Configured.** `.github/workflows/test.yml` runs `node --test` on pushes and pull requests. The local suite passed 15 tests after commit `537736f`; the corresponding hosted workflow result has not been recorded here. |

## Rubric evidence map

| Judging area | Evidence in this repository | Remaining work that would strengthen it |
| --- | --- | --- |
| Lifecycle Coverage and Depth | This lifecycle table, [plan](plan.md), [design decisions](design-decisions.md), tests, review, and deployment notes. | Complete a real, consented staff/customer research session and add observations and resulting decisions. |
| Codex Capability Use and Fit | Implemented browser workflow, server/API, tests, documentation, and iterative fixes in the repository. | Add a truthful session/evidence log with the specific tasks and tools used; do not infer hidden model telemetry. |
| Model and Reasoning-Effort Discipline | The active session used GPT-6; effort was not exposed. Design tradeoffs and limits are documented. | Record model/effort for future work when the interface exposes it; avoid assigning a value retroactively. |
| Working Result and Engineering Craft | Dependency-free app, 15 local tests, privacy boundaries, and an existing hosted demo. | Verify commit `537736f` on Render and demonstrate staff-to-staff refresh with two test accounts/devices. |
| Problem Worth Solving and Originality | QueueDesk addresses walk-in queue visibility and interruptions at small desks. | Validate the problem with actual staff/visitors and document what they say matters most. |

## Feedback still to collect

The product now has anonymous customer wait-estimate ratings and staff workflow signals. No real feedback from desk staff or customers has been collected yet. These controls do not replace interviews or observation. Do not invent quotations or mark user validation done until a real session happens. The [field test sheet](field-test.md) includes short prompts and a note format.

## Demo recording

No video has been recorded. Use the [demo script](demo-script.md) with the live backend, then add the recording URL and capture date here. The recording should show two different devices and must not include real customer information. A real recording cannot be claimed from automated tests.

## Models and tools

- See [Codex evidence log](codex-evidence.md) for the recorded model, stage-by-stage use, reproducible check, and evidence gaps.
- Model: GPT-6 (Codex session used for this implementation). Reasoning effort was not exposed in the session UI.
- Tools: repository file inspection and editing, Node.js built-in HTTP server, `node:test`, and browser verification of the static deployment.
- Do not add a model or tool to this list unless it was used for this project work.
- No numeric reasoning-effort value is recorded because the session UI did not expose one.

## AI-generated review

See [Codex review](codex-review.md). It is an AI-generated implementation assessment, not independent human review or user-feedback evidence.
