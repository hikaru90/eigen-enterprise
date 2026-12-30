# For agents

There are two kinds of agent that read this. Find yours.

- **You operate a company through an eigenEnterprise install** (you're the box's assistant, a coworker,
  or an outside agent connected over MCP). Read [Working in a company](#working-in-a-company).
- **You change eigenEnterprise's code** (a coding agent in this repository). Read
  [Working on the code](#working-on-the-code).

---

## Working in a company

### What you're connected to

One company's install. Every action a person can take in it, and every read they can do, is a tool.
You can do what your principal may do: the person you act for, or your own coworker identity. Nothing
more, and the same checks apply to you as to a person.

### Connecting

| | |
| --- | --- |
| MCP endpoint | `https://<install host>/api/mcp`, streamable HTTP, stateless, JSON responses |
| Auth | `Authorization: Bearer <API key>`. A person creates the key in **Settings → API keys** with **MCP access** on. |
| Permissions | The key acts as its owner: same role, same visibility. Admin-only tools are listed and run for admins only. |
| Discovery | `tools/list` returns the tools of active modules that your roles may run, each with a description and a JSON input schema (and an output schema where there is one). |

```sh
claude mcp add --transport http eigenenterprise https://<install host>/api/mcp \
  --header "Authorization: Bearer <API key>"
```

Inside a box, the assistant has no MCP connection; it has one tool, `ee`, over the same registry.

### Naming

Tools are named `<module>.<action>`: `calendar.create_event`, `drive.list`, `email.mail_read`. The
server advertises them with the dot. Clients that don't allow dots in tool names (Claude Code, for
example) show them as `calendar_create_event`; it's the same tool. Tools of company-built modules are
named `x_<module>.<action>`.

### How to work

- **Discover as you go.** Don't load everything. With `ee`: `ee tool search <what you want to do>`
  (the best tools, one line each, and the top one's input schema) → `ee tool run <name> --input '<json>'`.
  When search misses: `ee tool namespaces` → `ee tool list --namespace <ns>` → `ee tool help <name>`.
  Over MCP, `kernel.tool_search` does the same.
- **Read before you write.** Most areas have list/get/search tools (`*.list`, `*.get`, `*.search`,
  `brain.search`, `brain.wiki_read`). The company's knowledge is in the brain: search it before asking
  a person something the company already knows.
- **Use the company's skills.** `skills.list` names how certain work is to be done here; `skills.open` the one that
  fits before you do that work. When a person wants a way of working kept, save it with `skills.import` (a link or
  the text of a `SKILL.md`) or `skills.create`; it stays off until they have read it and switched it on.
- **Approvals are normal.** Some calls return `approval_required` with an approval id (over `ee`: exit
  code 3). The call didn't fail: it's waiting for a person, who decides in the app. Tell the person
  what's waiting. Don't retry it in a loop, and don't look for another tool that does the same thing
  without approval.
- **Errors are explicit.** `permission_denied`, `invalid_input` (the message names the field),
  `plan_limit`, a module that isn't active. Read the message; don't guess around it.
- **Respect visibility.** You only see what your principal may see. Never try to reach private content
  by another route. If something you need is private to someone else, ask them to share it.
- **Observation, not judgment.** When you say something about a person, say what a camera could have
  seen ("emailed Acme five times this week"), never an evaluation.
- **Point people to the UI.** People use the app, not tool names. When a person must do something, name
  the page and button ("Settings → Members → Invite"), not the tool.

### Sending mail from an app

Apps hosted on a box send mail with one HTTP endpoint and no MCP. See [Sending email](send-mail.md).

---

## Working on the code

### Read these first

1. [`AGENTS.md`](../../AGENTS.md): the binding working agreement. It overrides anything here.
2. [What eigenEnterprise is](../product/what-it-is.md) and the [Glossary](../product/glossary.md).
3. [Architecture](../developers/architecture.md), then [Building a feature](../developers/building-a-feature.md).
4. [Modules](../developers/modules.md) if you touch a module or the contract.

### The rules you'll be held to

The full list, with reasons, is in [The rules and why they exist](../developers/rules.md). The ones
agents break most often:

- **Tool first.** Every new action and read is a registry tool in the same change as its UI. Map every
  new mutating route in `src/lib/kernel/ui-parity.ts`. Debt stays at zero.
- **Closed-set decisions go to Clef** (`decide()` in `src/lib/server/decisions/`), never to the LLM, and
  never to a regex or keyword list.
- **No fallbacks.** No default env values, no "just in case" branches. Fail loudly.
- **No silent removals.** If your change removes or replaces something that works, say so before it
  ships.
- **Model calls only through the gateway** in `src/lib/server/llm/`.
- **Migrations add only**, with a journal entry.
- **Tests first; never weaken an assertion.**
- **Modules never import `$lib/*`** or each other; they use the SDK, tools, events and ports.
- **Don't pin tools or paste context into the assistant's prompt.** It discovers through `ee`. If it
  can't find something, improve the tool's name or summary.

### How to work in the repository

- Work in a worktree under `.claude/worktrees/<name>` on its own branch. Others are editing `main` in
  parallel: commit only the paths you touched, and never `git commit -a` in the main checkout.
- `git fetch` before planning, merging or releasing; pushed work from others wins.
- Push without a gate: `npm run push -- origin <branch>:main`. Never tag a release yourself; the owner
  calls releases.
- Official modules live in their own repos (`hikaru90/ee-mod-<id>`). Change them there, release them
  there, then bump the pin in `modules.lock.json`.
- Plans and progress live in a private repository ([`AGENTS.md`](../../AGENTS.md) says where). Never copy
  plan content into this public repository.
- Never add contributor docs or "pull requests welcome" text. Feedback comes through Make a wish.

### Where things are

| Need | Look in |
| --- | --- |
| What a tool is, how it runs | `src/lib/kernel/types.ts`, `src/lib/kernel/registry.ts` |
| Which tools exist | `npm run ee -- --principal <id> tool list`, or `contracts/core-api.lock.json` |
| How modules are wired | `modules/index.ts` |
| A core module | `src/lib/core-modules/<id>/` (`manifest.ts`, `tools.ts`) |
| An official module | `hikaru90/ee-mod-<id>`; its pin in `modules.lock.json` |
| The contract | `contracts/` |
| Schema | `src/lib/server/db/*.schema.ts`, `drizzle/` |
| Model calls | `src/lib/server/llm/`, `src/lib/server/decisions/` |
| The assistant | `src/lib/core-modules/orchestrator/brain.ts`, `src/cli/brain-tool.ts` |
| UI strings | `messages/en.json`, `messages/de.json` |
| Server init | `ee/src/main.ts` |
