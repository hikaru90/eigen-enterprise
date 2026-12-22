# Glossary

The words used across the product, the code and the docs. Code locations are given where a word maps to
one place.

**Approval.** A tool call that waits until a person says yes. Which calls wait depends on the tool
(`approvalRisk`, `approvalAlways`) and the company's approval mode: *ask* (every gated call waits),
*reasonable* (only calls that leave the company wait) or *allow all*. Code: `src/lib/kernel/approvals.ts`.

**Assistant.** The company agent a person talks to, on every page and in chat. It acts as that person
(a *delegated principal*), with exactly their permissions. Its only tool is `ee`, through which it
discovers and runs registry tools. Code: `src/lib/core-modules/assistant/`, `src/lib/core-modules/orchestrator/`.

**Audit class.** Every tool is `read`, `mutate` or `external` (reaches outside the company). Non-read
tools must say in plain words what they did (`activity`), which becomes the activity feed.

**Box.** One running install of eigenEnterprise for one company: the app, Postgres, Caddy and the
company's websites and apps, on one server, run by `ee`.

**Brain.** The company's shared memory: a knowledge graph (Apache AGE) plus embeddings (pgvector) built
from what happens in the modules, and a wiki the brain keeps current. Answers are filtered by what the
asker may see *before* ranking. Code: `src/lib/server/brain/`, `src/lib/core-modules/memory/`.

**Contract (core-api).** The versioned surface a module may use: registry tools, events, ports and the
SDK. Additions bump the minor version; breaking changes need a deprecation with `howToMigrate` and a major
bump. Code: `contracts/`.

**Core module.** A module compiled into the core: assistant, chat-gateway, company-modules, email,
members, memory, orchestrator. Code: `src/lib/core-modules/`.

**Company-built module.** A module a company's own assistant writes for that company (`modules.scaffold`
… `modules.deploy`). It runs as its own process, talks to the kernel over a socket, and its source is
published as Apache-2.0 before it runs. Manifest: `module.yaml`.

**Coworker.** An AI agent with its own identity, role, tool scope and rhythm (a schedule or events it
reacts to). It always has member rights at most. Module: `coworkers`.

**Decision model (Clef, formerly Jev).** A model that answers questions with a closed set of answers (yes/no, one of N,
a band). Used for every classification step, so the LLM only ever writes new text. Code:
`src/lib/server/decisions/decide.ts`, `src/lib/server/llm/llm-decide.ts`.

**`ee` (server init).** The binary under systemd on a box: `bootstrap`, `upgrade`, `rollback`, `backup`,
`restore`, `domain`, `secret`, `logs`, `status`. Code: `ee/`.

**`ee` (registry CLI).** A thin command line over the registry: `ee tool namespaces | list | help | run`,
`ee approvals …`, `ee openapi`. The assistant uses it as its hands; developers run it with
`npm run ee -- …`. Code: `src/cli/`.

**Event.** An append-only record that something happened (`tool.executed`, `members.joined`, …), stored
in `kernel_events`. Modules emit events and subscribe to them. Code: `src/lib/kernel/events.ts`,
`src/lib/kernel/event-catalog.ts`.

**Gateway (LLM).** The one place every model call goes through, with model routing per task, per-person
caps and cost tracking. Code: `src/lib/server/llm/`.

**Island.** A module's own page or widget, rendered on the server and hydrated in the browser inside the
core's shell. Used for real apps (drive editor, calls, messages, brand canvas). Code: `src/lib/module-host/`.

**Kernel.** The heart of the core: the registry, principals, events, approvals, module activation.
Code: `src/lib/kernel/`.

**MCP.** Model Context Protocol. `https://<host>/api/mcp` exposes the registry to outside agents,
authenticated by an API key with MCP access.

**Make a wish.** The in-app way to send feedback or request a feature. The team votes; wishes are also
shared, without names, with the eigenEnterprise board.

**Module.** A unit of functionality: its tools, events, data (its own Postgres schema `mod_<id>`) and,
where needed, pages. Switched on per company. See [Modules](../developers/modules.md).

**Needs you.** The dashboard list of things waiting for a person: approvals, questions the brain could
not settle alone, proposals.

**Official module.** A module maintained by the eigenEnterprise team in its own repo
(`hikaru90/ee-mod-<id>`), released as a signed bundle and pinned by the core in `modules.lock.json`.

**Observation, not judgment.** The rule for anything the brain says about a person: only what a camera
could have observed.

**Port.** A named interface one module offers another (`<provider>.<name>`), looked up at call time, so
modules never import each other. Code: `src/lib/module-host/ports.ts`.

**Principal.** Whoever is calling a tool: `human`, `coworker`, `agent` (e.g. an API key) or `service`
(a module's background work). It carries roles (`admin`, `member`, …). Code: `src/lib/kernel/principals.ts`.

**Registry.** The list of every tool, and the only way to run one: `KernelRegistry.execute`.
Code: `src/lib/kernel/registry.ts`.

**Release.** A signed, versioned build of the core (`v0.x.y`) with its pinned modules. Boxes upgrade to
it with `ee upgrade`, or from Settings → Updates.

**Tool.** One action or read in the registry, named `<namespace>.<action>`, with a zod input schema,
roles, an audit class and a handler.

**UI parity.** The rule that everything the UI can do is a tool too. Every mutating route is mapped in
`src/lib/kernel/ui-parity.ts`; the allowed number of UI-only actions is zero.

**Visibility dial.** On every piece of content: private, shared with some, shared with everyone.
Separate from it, activity (who worked on what, when) is visible to the team.
