# Architecture

How eigenEnterprise is built, from one action to the whole box. File references are starting points
for reading the code.

## The shape

```
  person (web UI)    assistant / coworker     outside agent (MCP)      developer
        │              (its one tool: ee)       POST /api/mcp           npm run ee
        │                     │                       │                     │
        └─────────────────────┴───────────┬───────────┴─────────────────────┘
                                          ▼
                    KernelRegistry.execute(tool, input, { principal })
                                          │
        ┌─────────────────┬───────────────┼────────────────┬──────────────────┐
        ▼                 ▼               ▼                ▼                  ▼
   Postgres          company data    kernel_events    LLM gateway       module processes
   (+pgvector,       repo (git)      (audit, feed,    (chat, embed,     (company-built
    AGE, RLS)                        subscriptions)    Clef decisions)   modules, eem/1)
```

Everything runs on one server per company, under `ee` (systemd + Caddy). There is one app process (the
"os" workload), one Postgres, and one process per company-built module.

## The kernel: one way to do anything

The kernel lives in `src/lib/kernel/`. Its central idea: **an action that didn't go through the
registry didn't happen.**

### A tool

`src/lib/kernel/types.ts` defines `ToolDescriptor`:

```ts
export type ToolDescriptor = {
  name: string            // "namespace.toolname"
  module: string          // owning module id
  summary: string         // what agents and the OpenAPI doc read
  inputSchema: ZodType
  outputSchema?: ZodType  // validated after the handler; advertised over MCP
  permission: { roles: string[] }  // caller needs one role in common
  auditClass: 'read' | 'mutate' | 'external'
  approvalRisk?: 'internal' | 'public' | 'external' | 'destructive'
  approvalAlways?: true   // a person must approve every single call
  activity?(input, output): string  // required for non-read tools: the feed line
  handler: (ctx: ToolContext, input: unknown) => Promise<unknown>
}
```

A real one, from `src/lib/core-modules/assistant/tools.ts`:

```ts
{
  name: 'assistant.conversation_rename',
  module: ASSISTANT_MODULE_ID,
  summary: 'Give one of your own conversations with the company agent a name (...)',
  auditClass: 'mutate',
  approvalRisk: 'internal',
  activity: (input) => `Renamed a conversation to "${input.title.trim()}"`,
  inputSchema: renameInput,
  permission: { roles: ['admin', 'member'] },
  handler: async (ctx, input) => { /* … */ },
}
```

There is no "admin-only" flag: an admin tool is one whose roles don't include `member`.

### How a call runs

`KernelRegistry.execute` (`src/lib/kernel/registry.ts`) is the only run path. In order:

1. The principal is well formed.
2. The tool's module is active (fails closed).
3. The caller's roles allow it (`permission_denied`).
4. The company's plan allows it (`plan_limit`).
5. The approval gate: if the call must wait, it's stored redacted in `kernel_approvals` and the call
   returns `approval_required` with an approval id.
6. The input is parsed with zod (`invalid_input`).
7. The handler runs inside the caller's database scope, so row-level security applies.
8. The output is parsed.
9. A `tool.executed` event is written, with the `activity` line.
10. Successful `mutate` calls are committed to git when that's switched on.

### Principals

`src/lib/kernel/principals.ts`. A principal is `{ id, kind, roles }`, where kind is `human`,
`coworker`, `agent` or `service`.

- A **person** in the UI is `human` with the kernel roles of their company role: admins get
  `['admin', 'member']`, members `['member']` (`src/lib/server/auth/roles.ts`).
- The **assistant** acting for a person is a *delegated* principal: still that person, marked
  `via: 'brain'`. It can never do more than the person.
- An **API key** over MCP is `agent` with its owner's roles. A key never gets more than its owner.
- A **coworker** has member rights at most.
- A module's **background work** (event handlers) runs as a `service` principal `service:<module>`.

Inside a handler, `principalScope` puts people and coworkers into
`withDbUser` (`src/lib/server/db/`), which sets `app.current_user_id` so Postgres row-level security
filters every query. Kernel tables are company-level.

### Approvals

`src/lib/kernel/approvals.ts`. A call waits when its tool is approval-gated (listed in
`APPROVAL_REQUIRED_TOOLS` in `modules/index.ts` or in its manifest's `approvalGated`) or has
`approvalAlways`. The company's approval mode then decides:

| Mode | What waits |
| --- | --- |
| `ask` | every gated call |
| `reasonable` | gated calls whose `approvalRisk` isn't `internal` |
| `allow_all` | nothing; an `approval.auto_approved` event is still written |

`approvalAlways` ignores the mode: one approval covers exactly one call with exactly that input, and
only a person (not an agent) can give it. Approvals are decided through `kernel.approvals_decide`, in
the UI's approval cards, or with `ee approvals decide`. When a person clicks a button for their own
action, helpers such as `personRun` (`src/lib/server/org/person-run.ts`) treat the click as the
approval.

### Events

`src/lib/kernel/events.ts`. `emitKernelEvent` appends to `kernel_events` with a UUIDv7 id. Types are
`<namespace>.<past_tense>` and must be in the catalog (`src/lib/kernel/event-catalog.ts`). Events map to
CloudEvents 1.0 (`cloudevents.ts`).

- Every tool call writes `tool.executed`. The **activity feed** is a read model over these
  (`src/lib/server/activity/`).
- Modules subscribe with `events: { '<type>': handler }` and get at-least-once delivery, in order, with
  a cursor per module (`src/lib/module-host/subscriptions.ts`).

### UI parity

`src/lib/kernel/ui-parity.ts` maps every mutating entry point in `src/routes` (form actions and
POST/PUT/PATCH/DELETE handlers) to exactly one of: `tool('<name>')`, `humanOnly` (a person must do it,
such as registering a passkey), `transport` (plumbing such as uploads), `noEffect`, or `debt`. The
allowed debt is **zero**. `ui-parity.spec.ts` fails when a new route isn't mapped, and regenerates
`parity-debt.md`.

Pages call tools directly, for example in a form action:

```ts
const kernel = await appKernel()
await kernel.registry.execute('reminders.create', input, {
  principal: { id: userId, kind: 'human', roles: kernelRolesFor(role) },
  requestId: randomUUID(),
})
```

or through `personRun(user, tool, input)`.

## The doors into the registry

| Door | Where | Notes |
| --- | --- | --- |
| Web UI | `src/routes/**` | Form actions and endpoints call `registry.execute` or `personRun`. |
| MCP | `src/routes/api/mcp/+server.ts`, `src/lib/server/mcp/server.ts` | Streamable HTTP, stateless, JSON responses. Session or `Authorization: Bearer <key>` with MCP access. `tools/list` shows only active modules' tools that the caller's roles may run. Tool names keep their dots. |
| `ee` CLI | `src/cli/` | Boots the kernel in-process with `DATABASE_URL`; `--principal <id>` or `EE_CLI_PRINCIPAL_ID`. Exit code 3 means approval required. |
| The assistant | `src/cli/brain-tool.ts`, `src/lib/core-modules/orchestrator/brain.ts` | One tool, `ee`, run as the delegated person. `--principal` and `openapi` are refused. |
| OpenAPI | `src/lib/kernel/openapi.ts` | `ee openapi` prints an OpenAPI 3.1 document of the registry. |

## Modules

A module is a unit of functionality: tools, events, its own data and, where it needs one, its own
pages. There are three kinds:

- **core modules**, compiled in (`src/lib/core-modules/`);
- **official modules**, each in its own repo, shipped as signed bundles pinned in
  `modules.lock.json` and loaded in-process by `src/lib/module-host/`;
- **company-built modules**, written by a company's assistant and run as separate processes.

They reach the core only through the versioned contract in `contracts/`. All of this is in
[Modules](modules.md).

## Data

- **Postgres 16** is the system of record. The Drizzle schema is `src/lib/server/db/*.schema.ts`,
  re-exported from `schema.ts`. Kernel tables (`kernel_principals`, `kernel_events`, `kernel_approvals`,
  `kernel_module_activations`, …) are in `kernel.schema.ts`.
- **Row-level security** is per person: the app connects as a non-superuser role and sets
  `app.current_user_id`.
- Each official module owns a schema, `mod_<id>`, with its own migrations run as its own role.
- **pgvector** holds embeddings; **Apache AGE** holds the knowledge graph; **pg_cron** runs scheduled
  database work.
- **Company data as files.** Part of the company's data is moving to a git repository of files, with
  Postgres as an index rebuilt from them. See [Git-native company data](../git-native.md).
- Migrations are add-only; see [Testing and releasing](testing-and-releasing.md#migrations).

## The brain

The brain turns what happens in the modules into one company memory. The code is in
`src/lib/server/brain/` (`intake/`, `graph/`, `wiki/`), `src/lib/server/retrieval/` and
`src/lib/core-modules/memory/`.

1. **Intake.** Events and content (mail, messages, call transcripts, documents, thoughts) come in.
2. **Understand.** Entities (people, companies, projects) are resolved into one company graph. Small,
   typed activity edges record who did what; content nodes carry embeddings and their own access rights.
   Each statement about a person is classified as observation or judgment, and only observations are
   shared.
3. **Wiki.** The brain writes and keeps current a wiki of the company, readable with `brain.wiki_*`
   tools.
4. **Answer.** Retrieval combines vector search, full-text search and graph neighbours, filters by what
   the asker may see *before* ranking, then reranks.
5. **Initiate.** Durable background runs propose things in **Needs you**, ask questions the brain can't
   settle alone, and send the daily recap.

## Models

All model calls go through **the gateway** in `src/lib/server/llm/`, never a provider SDK directly.
The gateway picks the model per task (slots), enforces per-person daily caps and records the cost of
every call.

- **Chat**: `llmChatCompletion({ userId, messages, task, … })`.
- **Embeddings**: `llmCreateEmbeddings`, wrapped by `createThoughtEmbedding` (1536 dimensions).
- **Decisions (Clef)**: `decide(kind, input, { requestedBy, judge })` in
  `src/lib/server/decisions/decide.ts`. Every question with a closed set of answers goes here, not to
  the LLM. Decisions are logged (`decision_log`); low-confidence ones become questions in Needs you.

The rule of thumb is *the shape of the decision picks the engine*: closed answer → Clef; new text → LLM
(which then only writes, never also decides); similarity → embeddings; pure structure → no model.

**Passwords and keys never leave with a call.** The gateway (`llm/secret-shield.ts`) takes each one out of the request
before it is sent. In an agent's call it is sealed in the person's vault (`src/lib/server/secrets/`, table `secret_vault`,
AES-256-GCM under a key derived from `TENANT_MASTER_KEY`) and replaced by a reference, `secret://password-…`; in any other
call by a numbered one that is put back into the answer. A tool gets the value when the reference is passed in a field that
is a secret by its name: the registry fills it in after the approval and writes the reference back over the result, the error and
the audit line. Only its owner or an admin can read a value (`settings.secret_reveal`, a person's own click), never an agent. The company's owner and admins can use every entry; everyone else, AI co-workers too, their own and those
shared with them (row security on `secret_vault`). Detection goes by format only (`secrets/detect.ts`): asking a model would send the secret.

## The assistant

The assistant is configured in `src/lib/core-modules/orchestrator/brain.ts` and wired in
`src/lib/server/boot.ts`. It runs on a durable loop engine (it survives restarts), acts as the person
it's talking to, and has exactly one tool: `ee`. It starts every question with a small context and
discovers tools as it needs them:

```
ee tool namespaces  →  ee tool list --namespace calendar  →  ee tool help calendar.create_event  →  ee tool run …
```

Nothing is pinned into its prompt (`ORCHESTRATOR_DIRECT_TOOLS = []`). That keeps a simple question
cheap. Don't "fix" an agent problem by pasting tools or context into the prompt; make the tool easier to
find and its summary clearer instead.

**Skills** (Settings → Skills, the `skills.*` tools, table `skill`) say how a kind of work is to be done. They are
for the assistant and the AI co-workers alike. A message carries only names and "when to use it" lines: the few
nearest by embedding, and of those marked "always" the ones Clef says the message needs
(`src/lib/server/skills/match.ts`, `orchestrator/skills-context.ts`). The AI then opens one with `skills.open`, a
step the chat shows. The rules:

- What the AI co-workers learn from a finished job is a skill too (`learned`, `src/lib/server/skills/learned.ts`,
  `learnedSkills` in the SDK's agent runtime). A new one is for co-workers only until an owner or admin has read it and
  switched it on; what a person wrote or switched off is never rewritten by a co-worker.
- Every skill keeps its earlier texts (`skill_version`, `skills.versions`, `skills.restore`).
- A skill is knowledge, never permission: rights and approvals stay as they are, and its files are read, never run.
- What the AI wrote, or what came from a link, is off until a person has read it and switched it on. No agent can
  switch one on or share one.
- Everyone has their own and can suggest one; only the owner and admins give one to the whole company. Row security
  holds this too (migration 0316).

## The server: `ee`

`ee/` is the init that runs a box. It's one bundled binary under systemd; Docker isn't used on servers.

- `ee/install.sh` checks the release signature, installs Node and `ee`, and hands over to
  `ee bootstrap`, which installs Postgres and Caddy, sets up the app as a workload and prints a link to
  claim the company.
- `ee upgrade` installs a new release next to the running one, switches over only once it's healthy,
  watches it, and rolls back on its own if it fails. `ee rollback` goes back by hand.
- `ee backup` / `ee restore` take and restore encrypted snapshots; `ee domain`, `ee certificate`,
  `ee secret`, `ee logs` and `ee status` manage the rest.
- The app reaches `ee` for things like domains and deploys through `substrate.*` tools.

Operator guide: [Install on a VPS](../operations/vps-install.md).

## Auth

Better Auth (`src/lib/server/auth.ts`): passkeys and emailed one-time codes; password sign-in is off.
People join by invite link. Coworker accounts can't get a session. API keys (`src/lib/server/api-keys/`)
are hashed, belong to a person, and have separate scopes for MCP and for sending mail.
