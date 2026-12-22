# The rules and why they exist

[`AGENTS.md`](../../AGENTS.md) is the binding list. This page explains the reasoning, so you can apply
the rules to cases they don't spell out. Reviews hold people and agents to the same rules.

## 1. No UI-only actions (top priority)

**Rule.** Everything a person can click is a registry tool first, and every read a person can do has a
read tool. The UI is a client of the registry. A UI-only action is a bug, not backlog: a feature ships
with its tool in the same change, and clearing debt comes before new features.

**Why.** The product's promise is that an agent can do everything a person can. Each UI-only action
breaks that promise for one task, and the assistant then fails in front of a user ("I can't do that").
Missing *reads* count too: an agent that can't read the inbox can't help with mail.

**In practice.** New mutating routes must be mapped in `src/lib/kernel/ui-parity.ts`; the spec fails
otherwise. Every admin tool also needs a button (usually in Settings), because people use the UI, not
tool names.

## 2. The shape of the decision picks the engine

**Rule.** A question whose answer comes from a closed set (yes/no, a category, one of N, a band,
observation vs judgment) goes to the **decision model (Clef, formerly Jev)**. New text is the LLM's job, and the LLM then
only writes; it never also decides. Similarity is the embedding model's job. Pure structure needs no
model. A step that mixes these is split.

**Why.** Decisions from an LLM are expensive, hard to log and drift with the prompt. Clef answers are
cheap, typed, logged in `decision_log`, and low-confidence ones go to a person.

## 3. No string heuristics for meaning

**Rule.** Never decide what something *means* with regex, keywords or substring checks
(classification, routing, entity types). Use a model, an ontology and a schema. Code after the model
may only parse, validate and store.

**Why.** Heuristics work for the first test case and fail silently on every company that writes
differently, in another language, or with a typo. The product serves companies we've never seen.

## 4. No fallbacks, no silent degradation

**Rule.** No `|| 'localhost'` defaults for environment, no bypass paths, no temporary shims. When
something required is missing, fail loudly with a clear error.

**Why.** A fallback hides a broken box until a customer finds it. A loud failure at boot is found in
minutes.

## 5. No silent removals

**Rule.** Removing or replacing working functionality (a workflow, an option, a page, a tool) is
announced to the owner before it ships. A regression of a working flow is a bug, not a refactoring side
effect.

**Why.** Companies build habits and agents build workflows on what exists. Something disappearing
without notice breaks both.

## 6. Observation, not judgment

**Rule.** What the brain shares about a person is what a camera could have observed ("emailed Acme
five times this week"), never an evaluation ("only emailed five people").

**Why.** A company brain that judges people turns into surveillance and destroys trust in the tool.
People draw their own conclusions from facts.

## 7. Private means private

**Rule.** Private content is readable by its owner only, with no admin override. Retrieval filters by
the asker's access *before* ranking, and summaries are built per audience, never across audiences.

**Why.** Filtering after ranking, or summarising across audiences, leaks private material into
shared answers.

## 8. Every model call goes through the gateway

**Rule.** No direct provider calls. Use `src/lib/server/llm/`.

**Why.** The gateway enforces per-person caps, routes models per task and records the cost of every
call, which companies see in Activity. A direct call is invisible spend.

## 9. Migrations only add

**Rule.** Every schema change is a new `drizzle/NNNN_name.sql` plus its journal entry, plus the schema
update in `src/lib/server/db/`. Drops, renames, type changes and `SET NOT NULL` go one release later
in a file marked `-- ee:contract`.

**Why.** Boxes upgrade with automatic rollback. The previous release must still run on the new schema,
or a rollback breaks the box.

## 10. Tests first, never weakened

**Rule.** Write the failing test first for features and fixes. Never weaken an assertion to make a
build pass; fix the cause.

**Why.** No one can test thousands of divergent boxes by hand. The test suite is what lets a release go
out to all of them.

## 11. Svelte: no `$effect` for control flow

**Rule.** Use explicit events, handlers and `onMount`. `$derived` for pure view state is fine.

**Why.** Effects that trigger actions run at surprising times, run twice, and are hard to follow.

## 12. Secrets

**Rule.** Never commit secrets. Never log raw credentials; redact anything named `*key`, `*token`,
`*secret` or `password`.

**Why.** The repository is public, and logs end up in bug reports and agent prompts.

## 13. Modules use the contract, never the core's insides

**Rule.** A module imports only the SDK (`eigen-sdk/*`), its own files, `node:*` and declared packages.
Never `$lib/*`, never another module (use its port or embed). A contract change gets a version bump and
conformance tests.

**Why.** Every box can run modules no one else has. A narrow, versioned contract is the only thing that
lets the core upgrade without breaking them. See [Modules](modules.md).

## How the team works

- **Several people and agents work on `main` at once.** Work in a worktree under `.claude/worktrees/`,
  commit only the paths you changed, and fetch before you merge.
- **Plans are private.** Planning and progress live in a separate private repository. Don't copy plan
  content into this repository, which is public.
- **No outside contributions.** The repository is public, but it takes no pull requests from outside.
  Feedback comes in through Make a wish.
