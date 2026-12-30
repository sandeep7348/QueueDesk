# Codex evidence log

This log records implementation work visible in the project history. It does not claim that Codex replaced user research or an independent review.

## Model and effort

- **Model used:** GPT-6 in Codex.
- **Reasoning effort:** not shown by the session UI, so no numeric effort value is claimed.
- **Other models:** none recorded for this work.

## Work and evidence

| Work stage | Codex contribution | Evidence to inspect |
| --- | --- | --- |
| Understand and plan | Helped turn the queue problem into a bounded prototype plan and identified missing field evidence. No real interview was performed by Codex. | [Project plan](plan.md), [field test sheet](field-test.md) |
| Design | Reviewed the local/shared privacy boundary, customer-link permissions, check-in behavior, polling tradeoffs, and known persistence/conflict limits. | [Design decisions](design-decisions.md) |
| Build | Edited staff/customer views, shared queue state, access flows, local reports, and staff refresh behavior in the repository. | Git commits, `app.js`, `customer.js`, `server.js` |
| Test | Added and ran built-in Node tests for browser logic, API validation, customer display, and refresh/edit race behavior. | `test/app.test.js`, `test/customer.test.js`, `test/server.test.js`; run `node --test` |
| Review | Checked the resulting diff and documented limits instead of treating automated checks as user validation. | [Codex code review](codex-review.md), [evidence pack](evidence-pack.md) |
| Deploy | Used browser inspection to verify earlier hosted UI behavior. The latest staff-refresh commit still needs confirmation on Render and with two staff devices. | [Hosted demo](https://queuedesk-6yzs.onrender.com), [demo script](demo-script.md) |

## Reproducible checks

From the project root, run:

```sh
node --test
```

The latest recorded local run passed 15 tests. GitHub Actions is configured in `.github/workflows/test.yml`; add the actual run link and result after the workflow finishes for commit `b0dc1a6`.

## Evidence still needed

- A real, consented staff or customer session with anonymized notes.
- A short recording of the two-device flow, reviewed for private data.
- A verified Render deployment and two-staff-device refresh observation for the latest commit.
- The GitHub Actions run URL for the latest commit.
