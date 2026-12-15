# eigenEnterprise documentation

eigenEnterprise is one open-source app that runs a whole company: email, chat, calls, files, calendar,
website, CRM and a company brain, on one server the company controls. Every action in it is a typed tool,
so people and AI agents work in the same company through the same doors.

Pick the path that fits you.

## I want to understand the product

1. [What eigenEnterprise is](product/what-it-is.md): the idea, who it's for, what's in the box, and how
   the parts fit together.
2. [Glossary](product/glossary.md): the words we use (box, kernel, tool, principal, module, brain,
   coworker, Jev, …), each in two or three sentences.

## I'm a developer joining the team

Read these in order. Together they take about an hour and replace a week of reading code.

1. [Getting started](developers/getting-started.md): set up a checkout, the test database, and how you
   see a change working when there is no dev server.
2. [Architecture](developers/architecture.md): the kernel, how one action flows from a click (or an
   agent) to the database, events, the brain, the LLM gateway, the server init.
3. [The rules and why they exist](developers/rules.md): the handful of rules that reviews enforce, with
   the reasoning behind each.
4. [Building a feature](developers/building-a-feature.md): the recipe, tool first, then UI, with a
   checklist.
5. [Modules](developers/modules.md): core modules, official modules in their own repos, company-built
   modules, and the versioned contract between them and the core.
6. [Testing and releasing](developers/testing-and-releasing.md): test layers, the gate, pushing,
   tagging a release, migrations.

## I'm an AI agent

- [For agents](agents/README.md): whether you are a coding agent working in this repository or an agent
  operating a company through an install (MCP or the `ee` tool), start here.
- [Sending email](agents/send-mail.md): the one HTTP endpoint for mail.
- Coding agents also follow [`AGENTS.md`](../AGENTS.md), the binding working agreement.

## I run a server

- [Install on a VPS](operations/vps-install.md): install, DNS, upgrades, rollback, backups.
- [Tenant envelope encryption](operations/tenant-envelope-encryption.md): how secrets are encrypted at
  rest.
- [Git-native company data](git-native.md): company data as files in a git repo, Postgres as the index.

## Design

- [Design system](design-system.md): the workspace look, tokens, page frames.
- [Brand palette](brand-palette.md) and [brand strategy](brand-strategy.md).

## Older material

eigenEnterprise started from **eigen**, a personal memory app. These folders were copied over from it
and describe that app, not this one. Read them for history only; where they disagree with the pages
above, the pages above win.

- `repo-map/`, `planning/`, `assessment/`, `testing/README.md`, `launch-checklist.md`,
  `getting-started/onboarding-and-setup.md` (partly), `payments.md` (partly).
