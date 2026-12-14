<div align="center">

<img src=".github/assets/logo.svg" alt="eigenEnterprise" width="96" height="96">

# eigenEnterprise

**Your whole company, in one place.**

Email, chat, video calls, files, calendar, website and a company brain in one open-source
workspace, with an AI assistant that can do everything the app can do.

[Website](https://eigenenterprise.app) · [Live demo](https://demo.eigenenterprise.app) ·
[Self-host](docs/operations/vps-install.md) · [Releases](https://github.com/hikaru90/eigen-enterprise/releases) ·
[Contributing](CONTRIBUTING.md)

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Latest release](https://img.shields.io/github/v/release/hikaru90/eigen-enterprise?sort=semver)](https://github.com/hikaru90/eigen-enterprise/releases/latest)

</div>

---

## What it is

eigenEnterprise is the software a small company runs on: an open alternative to Microsoft 365, Google Workspace
and Slack in one app. Each company gets **its own install with its own database**. Nothing is shared between
companies, and everything in it can be exported at any time.

It is built for AI from the ground up. Every action you can click is also a tool, so the built-in assistant,
the `ee` command line and any MCP client can do the same things a person can, under the same permissions,
approvals and audit log.

## What's inside

| | |
| --- | --- |
| **Website** | Your public site on your own domain, edited in the same app. |
| **Email** | Mail on your domain, shared inboxes, newsletters, campaigns and flows. |
| **Messages** | Channels and direct messages for the team. |
| **Calls** | Video calls in one click, with agenda, chat and an optional transcript. |
| **Drive** | Company files, documents, spreadsheets and PDFs, shared as you choose. |
| **Calendar** | Appointments, availability, booking pages and invitations. |
| **Company brain** | Notes, tasks and projects, a knowledge graph and a wiki the assistant keeps up to date. |
| **Brand** | One look and one voice: a brand guide every other module writes with. |
| **Contacts** | People and companies you work with, and who last spoke to them. |
| **Members** | Invite by link; everyone signs in with a passkey. |
| **Coworkers** | AI coworkers with their own roles, schedules and tools. |

More modules (Search Console, repositories, domains and others) live in [`modules/`](modules/), and companies can
build their own.

## How it works

- **One company, one install.** SvelteKit and Postgres (with pgvector and Apache AGE) on a single server, run by
  `ee`, a small init that installs Postgres and Caddy, deploys health-checked releases and keeps backups.
  No Docker is needed on the server.
- **One registry for every action.** Each action is a typed tool in the kernel registry. The web UI, the `ee` CLI,
  the MCP server, the OpenAPI document and the assistant all call it the same way:
  permission check → approval → audit event → handler.
- **Modules over a versioned contract.** Features ship as modules that reach the core only through a published
  contract (tools, events, UI slots, data). Updates never wait for a module; a module that breaks is switched off
  and repaired.
- **Models behind one gateway.** Every model call goes through a single gateway that tracks cost. Use the hosted
  inference or bring any OpenAI-compatible endpoint.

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
owner. Upgrades are one command (`ee upgrade`) and keep a rollback copy. The full guide, including ports, DNS
and rollback, is in [docs/operations/vps-install.md](docs/operations/vps-install.md).

## Development

Requirements: Node 22.19+, Docker (for the test database).

```sh
npm ci
cp .env.example .env  # local defaults point at the test database
npm run db:up         # Postgres with pgvector + Apache AGE on :5433 (tests only)
npm run db:migrate
npm run test:unit     # unit tests
npm run check         # types
npm run lint
```

There is no dev server. Changes are developed against tests: unit (Vitest), components (real Svelte in a real
browser) and end-to-end (Playwright, which starts and stops its own harness). `npm run ci:local` runs the full
gate. Read [`AGENTS.md`](AGENTS.md) before you change anything: it holds the rules every change follows,
for people and coding agents alike.

| Path | What's there |
| --- | --- |
| [`src/lib/kernel/`](src/lib/kernel/) | Action registry, principals, events, approvals, modules |
| [`src/lib/core-modules/`](src/lib/core-modules/) | Email, memory, members, assistant, chat gateway |
| [`modules/`](modules/) | Feature modules (drive, calendar, calls, website, brand, …) |
| [`contracts/`](contracts/) | The versioned module contract and SDK |
| [`src/cli/`](src/cli/) | The `ee` CLI, a thin client of the registry |
| [`ee/`](ee/) | The server init: install, deploy, upgrade, backups |
| [`drizzle/`](drizzle/) | SQL migrations (expand/contract only) |
| [`plan/`](plan/) | Architecture plans and the progress log |

## Contributing

Pull requests and modules are welcome. No CLA, just a DCO sign-off (`git commit -s`).
See [CONTRIBUTING.md](CONTRIBUTING.md).

## Security

Please report vulnerabilities privately, as described in [SECURITY.md](SECURITY.md). Releases are signed, and
`install.sh` and `ee` refuse anything without a valid signature.

## License

[Apache-2.0](LICENSE).
