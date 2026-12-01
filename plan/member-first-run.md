# Member first-run — the welcome for people who join

**Trigger (owner, 2026-12-01):** five team members join os.cerberusblue.com on 2026-12-03, onboarded live over an
eigenEnterprise call. Owner choices: they will use all four areas in week one (team chat + calls, shared knowledge,
customer work, tasks + projects); they are team (employees/partners), not externals; build the **member first-run**.
The rest (invites, groups, org chart, channels, welcome post, "Start here" doc, the call itself) is set up by hand
through the Cerberus MCP.

## The gap

Today: invite mail → `/invite` (name) → passkey → `/welcome/profile` (name + picture) → `/` →
`companyOnboardingFor()` is false for an invited member → `completeWelcomeOnboarding` + **redirect to /messages**.
The new person lands in an empty chat with ~15 nav items and nobody saying what any of it is for. The "Her"-grade boot
(`phase-2e-onboarding-redesign.md`) exists only for the owner.

## What ships

A member version of the boot sequence, on `/`, shown once to an invited (or open-join) member whose
`welcome_completed_at` is null. Same visual language as the owner boot (orb, one line at a time, sound on with mute,
`prefers-reduced-motion`, any key/click advances, a muted **Skip** in the corner; completing or skipping = never again).
Nothing is shown without a tangible purpose (`.pi/skills/tangible-purpose-ui`). UI language via paraglide (de + en).

1. **Boot → "Hello, {first name}."** **The identical boot the owner gets** (owner, 2026-12-01: "the same circle
   animation with the greeting"): the same point of light blooming into the breathing orb, the same swell, the same
   "Hello, {name}." act — the very same component/code path, not a lookalike. The name is already known (invite +
   profile step); never asked again.
2. **Two lines, no jargon:** "Welcome to {company}." → "Your messages, calls, documents, customers and tasks live
   here — and a company brain that remembers all of it and answers your questions."
3. **Your team:** "{inviter} invited you. These are the people here:" the members with picture, name and org-chart
   position (from the members/org read tools). One Continue. (No inviter line when the invite has no inviter.)
4. **Stay reachable:** "So nothing slips past you —" two real actions, each with a done state:
   *Install the app* (the existing PWA install prompt / iOS share-sheet hint; hidden when already installed) and
   *Turn on notifications* (the existing push subscribe, then a test notification). "Later" is allowed; it is not a gate.
5. **Handoff:** the orb dissolves into the company brain's chat with a seeded, deterministic turn (no LLM call):
   "Welcome, {name}. I'm {company}'s brain — I know what's in the messages, documents and projects you can see.
   Ask me something like 'What are we working on right now?', or tell me what you do here and I'll remember it."
   If the company has no working provider, the handoff goes to /messages instead (honest: no brain to talk to).

## Decisions (owner may veto)
- Replaces the silent redirect to /messages for a member's first arrival. Not a removal: the member still ends up in
  the app, one sequence later. Owner/admin onboarding is unchanged.
- Built as its own component next to `welcome-wizard.svelte` (that one is 1077 lines of owner acts: domain, mail,
  mind); shared pieces (orb, sound, line timing) are reused, not copied.
- Completion reuses the existing welcome completion; install/notification steps reuse the existing PWA and push code
  and notification tools — no new UI-only actions (`src/lib/kernel/ui-parity.ts`).
- No "say hi in #general" step: the onboarding happens on a live call, where that happens anyway.
- Invite mail stays as it is (owner did not pick the German invite mail).

## Tests (first)
- Unit: the gate — who sees the member first-run (invited/open-join member, first arrival, not harness), and that
  owner/admin flows are unchanged.
- Component: the sequence's acts, Skip, done states of install/notifications, the provider-less handoff.
- E2E: invite → profile → member first-run → brain chat with the seeded turn.

## Ship
Into the release on 2026-12-02, installed on os.cerberusblue.com and checked there with a fresh test invite before
2026-12-03. Freeze on onboarding day.
