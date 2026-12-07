# Plan limits (owner, 2026-12-07: "we need to enforce this")

What the website's plan table promises is enforced on hosted companies. Self-hosted and comped companies have no plan and no limits.

## Decisions (owner)
- The first 2 people are free. **Professional starts with the 3rd person**, whichever plan was picked at signup: 1 or 2 people have the Free limits on both; back to 2 people, back to the Free limits. Nothing is deleted.
- 3rd person on Free: the **owner confirms the price**, then the whole company is Professional. Card on file; charged once the person has joined.
- Brain full: it **stops learning**. Queued items wait and are learned after an upgrade.
- Free: the hosting keeps emergency backups; the company has none of its own.
- Archived (retention) = hidden but kept, in the export, back after an upgrade. **Not built yet**, see below.

## How
- The control plane sends `desired.plan` (feature `plan`, `planV1`): tiers by number of people, `maxSeats`, the price of the next person. ee gives it to os as `EE_PLAN`. os counts people itself, so a tier applies the moment somebody joins.
- One gate, `src/lib/server/plan/gate.ts`. Asked by: the user-create hook (every way to join) and `inviteMember`; Drive's local blob store; `queueCapture`, inbound webhooks and both brain compilers' claim; the tool registry and every co-worker turn; Settings → Backups and the backup tools.
- Upgrade: Settings → Members or `settings.plan_upgrade` → `POST /api/plan/v1/upgrade` with the per-box token and the price the owner saw.

- Payment and invoices: Settings → Members sends the owner to Stripe's customer portal (`POST /api/plan/v1/portal`): card, billing address, VAT number, invoices. We build none of that ourselves.

## Rules worth knowing
- A write up to 1 MB is never refused (nobody loses an edit), and incoming mail always arrives; both count.
- The company's own S3 bucket is not limited.
- A full brain still follows deletions and narrowed audiences. Tasks are not memories.

## Open
- Retention (Free 1 year, Professional 2, Enterprise 10): archiving across mail, chat, files and the brain.
- The owner is not notified when storage or the brain fills up; Settings → Members shows it.
