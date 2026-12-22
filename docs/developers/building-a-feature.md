# Building a feature

The recipe for a feature in the core or in a core module. For a feature inside an official module, the
same steps apply in the module's own repo; see [Modules](modules.md).

## The order

**Tool first, then the UI.** Design the feature as tools an agent could use, with no screen in mind.
The UI then becomes one client of those tools. If you start from the screen, you end up with a UI-only
action, which is a bug.

### 1. Decide the tools

For each thing a person can do, and each thing a person can see, write down:

- a name, `<namespace>.<verb>_<object>` (`calendar.create_event`, `tasks.list`);
- a `summary` written for an agent that has never seen the screen: what it does, when to use it, what
  it returns;
- the input as a zod schema (strict, with limits);
- `auditClass`: `read`, `mutate`, or `external` (leaves the company: mail, webhooks, publishing);
- the roles (`['admin', 'member']`, or `['admin']` for admin tools);
- for non-read tools, `approvalRisk` and the `activity` line ("Renamed a conversation to …");
- whether it must wait for approval.

### 2. Write the tests

Unit-test the tool against the kernel: input validation, permissions, the effect, the activity line.
Look at a neighbouring `tools.spec.ts` for the pattern. Tests that need Postgres are
`*.integration.spec.ts` or `*.pg.spec.ts` and skip without `DATABASE_URL`.

### 3. Implement and register the tool

- Add it to the module's `tools.ts` and list it in the module's `manifest.ts`. Registration fails if the
  two disagree.
- If it must be approval-gated, add it to the manifest's `approvalGated` (or, for core tools,
  `APPROVAL_REQUIRED_TOOLS` in `modules/index.ts`).
- Emit events for things others may react to; add new types to the event catalog.
- Anything classifying or choosing goes through `decide()` (Clef). Anything writing prose goes through
  the LLM gateway.

### 4. Build the UI on top

- Form actions and endpoints call the registry (`kernel.registry.execute(...)` or `personRun(...)`)
  rather than repeating the logic.
- Map every new mutating route in `src/lib/kernel/ui-parity.ts` to its tool.
- Every string goes into **both** `messages/en.json` and `messages/de.json` and is used as
  `m.key()` from `$lib/paraglide/messages.js`. A spec fails on hard-coded visible text.
- Follow the [design system](../design-system.md): workspace stage, white cards, black primary pills.
- No `$effect` for control flow.
- Component tests are `*.svelte.spec.ts` and must be added to the `include` list in
  `vitest.browser.config.ts` to run.

### 5. Schema changes, if any

Add `drizzle/NNNN_name.sql` and the journal entry in `drizzle/meta/_journal.json`, and update the schema
in `src/lib/server/db/`. Add only. See [Migrations](testing-and-releasing.md#migrations).

### 6. Commit and push

Commit only your paths, with a message that says what a person or agent can now do. Push without a
gate (`npm run push -- origin <branch>:main`). The release gate tests everything when the owner tags a
release.

## Checklist

- [ ] Every action and every read is a tool, with an agent-readable summary.
- [ ] Every new mutating route is mapped in `ui-parity.ts`; debt stays at zero.
- [ ] Admin tools have a button in the UI (usually Settings).
- [ ] Tests were written first and pass.
- [ ] Closed-set decisions use Clef; prose uses the gateway; no string heuristics.
- [ ] No fallbacks; required config fails loudly.
- [ ] Nothing that worked before was removed without announcing it.
- [ ] Strings in `en.json` and `de.json`.
- [ ] Migrations add only, and have a journal entry.
- [ ] No secrets in code or logs.

## When the feature needs something from another module

Don't import it. Use the other module's registry tools, its events, or a **port** it offers
(`<provider>.<name>`, looked up at call time). If what you need doesn't exist, add it to that module as a
tool or port first.
