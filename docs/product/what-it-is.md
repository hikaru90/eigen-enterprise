# What eigenEnterprise is

**In one sentence:** eigenEnterprise is the place where a company's work happens (mail, chat, calls,
files, calendar, website, customers, projects), built so that an AI agent can do everything a person
can, under the same rules, and knows what the company knows.

## The problem it solves

A small company pays for a dozen tools before it does any work: an office suite, a chat, a video tool,
file storage, a booking link, a newsletter tool, a website builder, a CRM, a wiki. Each tool has its
own login, its own copy of the data and its own per-seat bill.

When the company then wants AI to help, it hits a wall. An assistant inside one of those tools sees only
that tool. It doesn't know the deal discussed in a call, the contract in the drive, or that the customer
mailed three times this week. Connecting the tools afterwards gives an agent a keyhole view at best.

eigenEnterprise starts from the other end: **one app, one database, one permission model**, and every
action in it is a tool an agent can call.

## Three ideas that shape everything

### 1. Everything is a tool

Every action a person can take in the app (send a mail, move a file, accept an invitation, change a
setting) is a typed **tool** in one **registry**, and every read a person can do has a read tool.
The web UI is just one client of that registry. The others are:

- the built-in **assistant**, which acts for the person talking to it;
- **AI coworkers**, agents with their own role, schedule and tool scope;
- any outside agent (Claude, Codex, your own) connecting over **MCP** with an API key;
- the **`ee` CLI**, used by the assistant and by developers.

All of them go through the same checks: is the module active, may this caller do this, does it need a
person's approval, is the input valid. Every call is written to the audit log. A UI-only action, one the
agent can't take, counts as a bug.

### 2. One company brain

The modules report what happens (who mailed whom, who worked on which project, what a call decided)
into one **company brain**: a knowledge graph in Postgres (Apache AGE) with embeddings (pgvector), and a
**wiki** the brain keeps current. The assistant answers from it, and each person gets answers only
from what they may see.

The brain works in four layers:

| Layer | What happens |
| --- | --- |
| **Act** | People (in the UI) and agents (in chat or in the background) call the same tools. |
| **Happen** | Each action leaves a trace: who, what, which artifact, which project, when. |
| **Understand** | The traces and the content become one graph of people, projects, customers and decisions. |
| **Initiate** | The brain notices things and proposes them in **Needs you**: drafts, reminders, follow-ups. |

Two rules govern what the brain may share:

- **Content has a visibility dial**: private, shared with some, shared with everyone. Private means
  only the owner, with no admin override.
- **Observation, not judgment.** What the brain says about a person is what a camera could have seen
  ("emailed Acme five times this week"), never an evaluation ("only emailed five people").

### 3. One company, one server

Each company gets its own install, a **box**: the app, Postgres, files, websites and apps on one
server. Nothing is shared between companies. The server is run by **`ee`**, a small init under systemd
that installs Postgres and Caddy, gets certificates, upgrades with a health check and automatic rollback,
and takes encrypted backups. The company can export everything it owns at any time.

eigenEnterprise is Apache-2.0. A company can self-host it or use the hosted offer.

## What's in the box

| Area | What it does | Replaces |
| --- | --- | --- |
| **Email** | Mail on your own domain, shared inboxes, newsletters, campaigns, flows, templates | Workspace mail, Mailchimp |
| **Messages** | Channels and direct messages | Slack, Teams |
| **Calls** | Video calls with agenda, chat and optional transcript | Zoom, Meet |
| **Drive** | Folders, documents, spreadsheets, PDFs, revisions, sharing | Google Drive, Office |
| **Calendar** | Events, invitations, booking pages | Google Calendar, Calendly |
| **Contacts / CRM** | People, companies, deals, pipelines, your own fields | A CRM |
| **Website** | The company site and your own apps, deployed from GitHub | Site builders, hosting |
| **Brain** | Thoughts, tasks, projects, a knowledge graph and a wiki | Notion, Confluence |
| **Brand** | One guide for look and voice that every module writes with | A brand PDF |
| **Coworkers** | AI agents with a role, a rhythm and a scope | Separate agent tools |
| **Support** | A chat on your website, answered by AI, handed to a person when needed | Intercom |
| **Recap** | A short daily summary of what happened | Status meetings |
| **Search Console** | Your numbers from Google and Bing search | SEO dashboards |

Every area is a **module**. Modules can be switched on and off per company, and a company can have
its assistant build new ones (see [Modules](../developers/modules.md)).

## How a person experiences it

- They sign in with a **passkey** (or an emailed code). The team is invited by link.
- The **dashboard** shows what needs them: approvals, questions from the brain, tasks, follow-ups.
- The **assistant** is on every page. They ask it things ("what did we agree with Acme?") or hand it
  work ("draft the follow-up and put it in my drafts"). It acts with their permissions.
- Risky actions by agents wait in **approvals** until a person decides. The company picks how strict
  that is: ask for everything, ask only for things that leave the company, or allow all.
- **Make a wish** (top right) is how anyone sends feedback or asks for a feature.

## How an agent experiences it

An agent sees a list of tools named `<module>.<action>` (`calendar.create_event`), each with a
description and a JSON input schema. It calls them and gets typed results. It can do what its
principal (the person it acts for, or its own coworker identity) may do, and nothing more. The
assistant inside the box starts with almost no context and discovers tools as it needs them
(`ee tool namespaces` → `ee tool list` → `ee tool help` → `ee tool run`), so it stays cheap and
never needs a giant prompt. Details: [For agents](../agents/README.md).

## What it is not

- **Not a bundle of separate apps.** One database, one permission model, one audit log, one brain.
- **Not a chat wrapper around other SaaS.** The work happens here, so the brain sees it first-hand.
- **Not a multi-tenant SaaS.** One company per install, its data on its server.
- **Not built on a plugin free-for-all.** Modules reach the core only through a narrow, versioned
  contract, so a company can extend its box without forking it.

## Where to go next

- The words: [Glossary](glossary.md).
- How it's built: [Architecture](../developers/architecture.md).
- Running your own: [Install on a VPS](../operations/vps-install.md).
