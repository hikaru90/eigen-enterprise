<div align="center">

<img src=".github/assets/logo.svg" alt="eigenEnterprise" width="96" height="96">

# eigenEnterprise

**Cancel your subscriptions. Build an AI-native company from the ground up.**

Email, chat, video calls, files, calendar, website, CRM and a company brain in one open-source app,
running on one server you control. Every action in it is an MCP tool, so any agent can work in your
company the way your team does.

[Website](https://eigenenterprise.app) · [Live demo](https://demo.eigenenterprise.app) ·
[Self-host](docs/operations/vps-install.md) · [Releases](https://github.com/hikaru90/eigen-enterprise/releases)

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Latest release](https://img.shields.io/github/v/release/hikaru90/eigen-enterprise?sort=semver)](https://github.com/hikaru90/eigen-enterprise/releases/latest)

</div>

---

## The problem

A small company pays for a dozen subscriptions before it does any work: an office suite, a team chat, a video
tool, file storage, a scheduling link, a newsletter tool, a website builder, a CRM, a wiki. Each one bills per
seat, keeps its own copy of your data and has its own login. And when you want AI to help, it can see only
the one app it lives in, so it never knows what your company actually does.

## What eigenEnterprise replaces

One app, one database, one bill.

| You pay for today | In eigenEnterprise |
| --- | --- |
| Microsoft 365, Google Workspace | **Email** on your domain with shared inboxes, **Drive** with documents, spreadsheets and PDFs, **Calendar** |
| Slack, Teams | **Messages**: channels and direct messages |
| Zoom, Google Meet | **Calls**: one-click video calls with agenda, chat and an optional transcript |
| Calendly | **Booking pages** in Calendar |
| Mailchimp, newsletter tools | **Newsletters, campaigns and flows** in Email |
| Website builders, hosting | **Website** on your own domain, plus your own apps deployed next to it |
| A CRM | **Contacts**: people, companies, pipeline and follow-ups |
| Notion, Confluence | **Company brain**: notes, tasks, projects, a knowledge graph and a wiki the assistant keeps current |
| Brand guidelines in a PDF | **Brand**: one guide for look and voice that every module writes with |

Everyone signs in with a passkey; you invite your team by link.

## Build with AI from the ground up

eigenEnterprise is the place where your company's work happens, so an agent working in it has the whole
picture: the mail, the files, the calls, the projects and who did what.

- **Everything is a tool.** Every action a person can take in the app is a typed tool in one registry, and every
  read has a read tool. There are no UI-only actions. The web UI is just one client of that registry.
- **Any agent, through MCP.** Claude, Codex or your own agent connects to the MCP endpoint with an API key
  and can do what the key's owner can do.
- **Same rules for people and agents.** Every call goes through the same permission check, approval gate and
  audit log, whoever makes it.
- **A built-in assistant and AI coworkers.** The assistant answers from the company brain and acts with tools.
  Coworkers are agents with their own role, schedule and tool scope.
- **Missing a feature? Have it built.** Your assistant writes a module against the versioned module SDK and
  deploys it on your server.
- **Your models.** All model calls go through one gateway with cost tracking. Use the hosted inference, or
  bring an EU provider's OpenAI-compatible endpoint. US providers are refused.

## For agents

The technical facts an agent needs to work with an eigenEnterprise install:

| | |
| --- | --- |
| MCP endpoint | `https://<install host>/api/mcp`, streamable HTTP (stateless, JSON responses) |
| Auth | `Authorization: Bearer <API key>`. A person creates the key in **Settings → API keys** with **MCP access** on. |
| Permissions | The key acts as its owner: same role, same visibility. Admin-only tools are listed and run for admins only. |
| Discovery | `tools/list` returns the tools of active modules only. Each tool carries its description and JSON input schema. |
| Naming | Tools are named `<module>.<action>` (`calendar.create_event`), over MCP too. Clients that don't allow dots in tool names (Claude Code, for example) show `calendar_create_event`. |
| Approvals | Some actions wait for a person's approval before they run. The call returns that, and the owner decides in the app. |
| Without MCP | The box's own assistant reaches the same registry through its `ee` tool (`ee tool namespaces`, `ee tool list`, `ee tool help <name>`, `ee tool run <name> --input '<json>'`). |

Connect Claude Code, for example:

```sh
claude mcp add --transport http eigenenterprise https://<install host>/api/mcp \
  --header "Authorization: Bearer <API key>"
```

## Everything on one server

Each company gets its own install: the app, Postgres (with pgvector and Apache AGE), files, websites and apps,
all on one server. Nothing is shared between companies, and Settings lets you export everything your company
owns at any time, as raw data with instructions to rebuild it.

The server is run by `ee`, a small init under systemd. It installs Postgres and Caddy, gets certificates,
deploys each release next to the running one and switches over only once it is healthy, and keeps a rollback
copy for every upgrade. No Docker is needed on the server.

## Get started

### Hosted

Sign up at [eigenenterprise.app](https://eigenenterprise.app). We run your install on servers in Germany, with
your domain, email and AI set up from day one.

### Self-hosted

On a fresh Ubuntu 24.04 or Debian 13 server (x64 or arm64, 4 GB RAM, 20 GB disk), as root:

```sh
curl -fsSL https://github.com/hikaru90/eigen-enterprise/releases/latest/download/install.sh \
  | sh -s -- --from https://github.com/hikaru90/eigen-enterprise/releases/latest/download --node-ip <public IP>
```

The installer checks the release signature, sets everything up and prints a one-time link that makes you the
owner. `ee upgrade` installs new releases. The full guide, with ports, DNS and rollback, is in
[docs/operations/vps-install.md](docs/operations/vps-install.md).

## Feedback

We don't accept pull requests or other outside contributions.

To tell us what you need, use **Make a wish**, the button at the top right of the app. Describe an idea, a bug
or something to polish; your team votes on it, and an agent picks it up. Each wish is also shared with us,
rewritten without names, unless an owner turns that off in **Settings → Company**.

Security issues are the exception: report them privately as described in [SECURITY.md](SECURITY.md).

## Repository

SvelteKit (Svelte 5), TypeScript, Postgres with pgvector and Apache AGE, Drizzle, Better Auth, LiveKit.

| Path | What's there |
| --- | --- |
| [`src/lib/kernel/`](src/lib/kernel/) | Action registry, principals, events, approvals, module activation |
| [`src/lib/core-modules/`](src/lib/core-modules/) | Email, memory, members, assistant, chat gateway |
| [`modules.lock.json`](modules.lock.json) | Feature modules (drive, calendar, calls, messages, CRM, website, brand, coworkers, …), each in its own repo, pinned by version |
| [`contracts/`](contracts/) | The versioned module contract and SDK |
| [`src/cli/`](src/cli/) | The `ee` CLI, a thin client of the registry |
| [`ee/`](ee/) | The server init: install, deploy, upgrade, backups |
| [`drizzle/`](drizzle/) | SQL migrations (expand/contract only) |

Documentation for people and agents: [`docs/`](docs/README.md). It explains what the product is, how it's built, and how to get up to speed. Coding agents working in this repository follow [`AGENTS.md`](AGENTS.md).

## Security

Releases are signed with an Ed25519 key, and `install.sh` and `ee` refuse anything without a valid signature.
See [SECURITY.md](SECURITY.md).

## License

[Apache-2.0](LICENSE).
