# QueueDesk project plan

## Problem statement

At a small walk-in desk, staff repeatedly answer “who is next?” and “how long will it take?” while trying to keep the line in order. QueueDesk gives staff one simple queue and lets visitors check an anonymous position and a rough estimate from their phones.

## Intended users

- **Primary:** staff at a small independent clinic, studio, or local service counter.
- **Secondary:** people waiting for a walk-in service who want a clear, low-friction status check.
- **Owner:** the person responsible for staff accounts and customer-link access.

This is a prototype for walk-in flow. It is not an appointment system, clinical record, or high-volume queue platform.

## Scope and boundaries

### Included

- Add, start, pause, resume, finish, and remove queue entries.
- Estimate waits from configured visit durations and locally learned completed durations.
- Share anonymous queue positions across staff devices and through a read-only customer link.
- Close and reopen check-ins while staff continue serving the current line.
- Provide staff sign-in, owner-controlled invitations/revocation, and customer-link replacement.
- Collect only structured aggregate feedback; provide anonymous local accuracy and daily reports.

### Excluded

- Names, contact details, health information, free-text customer notes, payments, appointments, or medical decisions.
- Durable production storage, account recovery, audit history, and conflict-free simultaneous staff editing.
- Claims that wait estimates are guaranteed or that the prototype is validated for a real clinic.

## Success checks

These are targets, not user-research findings:

1. A staff member can manage a synthetic visit from arrival through completion without losing its place after a pause.
2. A second signed-in staff device sees shared changes within five seconds under a working connection.
3. A customer can read position and estimate without receiving names or visit-type labels.
4. Closing check-ins blocks new arrivals but leaves current visits manageable.
5. Automated tests pass with `node --test`; the JSON store and lockfile are not needed by the test suite.

## Known risks and follow-up

- The current JSON file on the free Render service is ephemeral. A restart can erase accounts and queue state.
- Concurrent staff edits are last-write-wins. The polling guard protects edits made locally while a refresh is in flight, but it is not a distributed lock or conflict-resolution system.
- Local learning and reports are per browser, so multiple desks do not produce a shared operational history.
- Wait estimates need observation and real service-time measurements before anyone should rely on them.
- Before any production use, choose persistent storage and establish backup, retention, access, and recovery rules.

## Research status

No staff/customer interview or observed real-world workflow is documented yet. The prompts and consent-aware note sheet are in [field-test.md](field-test.md). Do not mark the problem as user-validated until a real session is completed and summarized there.
