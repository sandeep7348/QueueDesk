# Codex review

**Reviewer:** Codex (AI-generated implementation review; not an independent human review or user-feedback evidence)

You have built QueueDesk into a usable front-desk prototype: staff can manage a queue, customers can view anonymous positions, owners can manage access and replace shared links, and both sides can send structured feedback. The current suite has 15 automated tests covering account and role behavior, link replacement, estimation, customer views, check-in closure, and staff refresh handling.

You also made sensible privacy choices for a prototype: customer names and visit-type labels stay in the browser, customer links are separate from staff sessions, and feedback is stored as aggregate counts. Your service-time learning excludes demo visits and entries whose visit type is unknown on that browser. Your wait-accuracy report compares the estimate saved at arrival with the actual service start time and keeps the last 30 anonymous samples per visit type in that browser. Your daily CSV reports only local counts and wait metrics, with no customer names.

Your main engineering limitations are persistence and concurrent editing. The free Render deployment uses an ephemeral JSON file, so its owner account, queue, and feedback can disappear when the service restarts. Simultaneous staff changes are last-write-wins; polling does not provide conflict resolution. Learned service-time samples and wait-accuracy reports are local to each browser. These constraints are acceptable for a synthetic challenge demo, but not for real shop or clinic queues.

The next evidence step is to run the two-device script in [demo-script.md](demo-script.md), gather genuine staff and customer feedback, and record the demo. The latest staff refresh commit is pushed, but its Render deployment has not yet been verified. This review is a code-level assessment; it does not replace real-world checks or an independent reviewer’s opinion.
