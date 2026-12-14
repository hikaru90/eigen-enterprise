# CRM — concept (2026-12-14; owner decisions in §7)

Goal: a state-of-the-art, AI-native CRM that is as minimal and elegant as possible and still has every basic feature. Inspired by Attio (data model first), Affinity (relationship strength from metadata), Day.ai / Lightfield (records maintain themselves from conversations), Twenty (open-source object/view model).

## 1. The idea in one line

**The box already sees the relationships; the CRM is the lens.** Attio, Day.ai and Lightfield must first sync Google/Microsoft to learn who talks to whom. eigenEnterprise *is* the mailbox, calendar, call room and brain. So the CRM stores almost nothing typed by hand: it shows records the company graph already knows, ranks them by observed interaction, and lets people add the few judgments only a human makes (stage, value, owner, next step).

## 2. The model: five primitives (Attio's, mapped to what we have)

| primitive | what it is | here |
|---|---|---|
| **Object** | a kind of record | People, Companies (always on), Deals (on by default). Objects are data, so custom objects (Funds, Productions, Listings…) use the same engine. v1 ships the three standard ones + custom attributes; "new object" follows in v1.1. |
| **Attribute** | a typed field | text, number, currency, date, select, status, person (member), relation (record ↔ record, 1:1 / 1:n / n:m), email, phone, url, and **AI attribute** (see §4). System attributes (last interaction, strength, first seen) are computed, never typed. |
| **Record** | one person / company / deal | anchored to a `brain_entity` (person / organisation / deal kinds exist already). People are keyed by email addresses, companies by domain. One record per real thing; merges go through the existing brain dedupe. |
| **List** | a process over records | a pipeline is just a list with a status attribute: Sales, Fundraising, Partnerships, Hiring… A record can sit in several lists with different stages and **list attributes** (fields that exist only in that list) without cluttering the record. |
| **View** | a saved lens | table or board over an object or list: filters, sort, group by, visible columns. Personal or shared. |

That's the whole data model. There are no leads, no lead→contact conversion and no accounts hierarchy.

## 3. Zero entry: how records fill themselves in

1. **Interaction ledger (structure, no model).** Email, Calendar and Calls report *metadata only* for each interaction: participants' addresses, direction, channel, time, and which member was involved. The CRM keeps one row per interaction per record. From that it computes:
   - last interaction and next scheduled meeting;
   - interaction counts per 30 / 90 days;
   - **relationship strength** (recency × frequency × two-way, like Affinity's, deterministic);
   - **who knows them best** on our side.
   
   These are observations ("emailed Acme 5× this month"), never judgments.
2. **Auto-create (decision model).** A new address on a two-way thread or a meeting guest raises one closed-set question for Jev: *real relationship / automated sender / internal*. Only "real" becomes a Person record, with a Company record from the domain (free-mail domains excluded by a fixed list, structure). Nothing is created from newsletters or notifications.
3. **Timeline.** Each record's page shows mails, meetings, calls (with the Calls recap), notes, tasks and stage changes in one stream, pulled live from the owning modules through ports. The CRM stores references, not copies.
4. **Enrichment (light).** A company logo from its domain, plus an optional AI research attribute (§4). No paid data vendors in v1.

## 4. AI, by decision shape

| job | engine |
|---|---|
| Is this sender a relationship? Which stage does this deal look like it's in now? Which industry / size band? | **Jev**: closed-set questions. Results are *suggestions* on the record, accepted in one click. |
| One-line "where things stand", research summary of a company, call takeaways, draft follow-up mail | **LLM** via the gateway: writes only, with sources linked. |
| "Who at Acme have we met?", "deals closing this quarter over 10k" | the existing **assistant** over `crm.*` tools. No second chat box. |
| relationship strength, last touch, forecast sums | **no model**: SQL. |

Rules:
- **Human values win.** An AI attribute never overwrites a value a person typed.
- **Agent writes go through approval mode**, like every other module's.
- **No separate automation engine.** Automation stays with co-workers: they already have rhythms and event subscriptions, so `crm.*` events (record created, stage changed, list entry added) are their triggers.

## 5. The basics checklist (all in v1)

- **Records:** People, Companies and Deals, with custom attributes and relations.
- **Lists:** pipelines with stages, plus list attributes.
- **Views:** table and board (drag between stages); filters, sort, group; saved views, personal or shared.
- **Record page:** attributes, timeline, notes, tasks (the existing tasks), related records, lists it sits in.
- **Search:** quick search across records (in the existing ⌘K).
- **Import and dedupe:** CSV import (reuses the Contacts import parser) and merge duplicates (brain dedupe).
- **Email from a record:** through the email module's compose, sent from the member's own mailbox.
- **Forecast:** open value per stage (optional probability per stage), plus won/lost per month.
- **Sharing:** the Contacts visibility model (private / people / groups / team).
- **Import / sync:** from Contacts and Email's contacts (§6).
- **Tools for everything:** every action is a `crm.*` tool and every read is a read tool, so the `ee` CLI and the agent can do everything the UI can.
- **Export:** CSV export and the company export.
- **Keyboard first:** j/k to move, e to edit a cell, ⌘K, and `/` to filter.

**Deliberately left out:** territories, quotas, products and line items, quotes and invoices, sequences (Email campaigns covers outreach), lead-scoring formulas and a workflow builder.

## 6. Architecture

- **Module repo:** `ee-mod-crm` is its own repo, released like every other module.
  - Data lives in `mod_crm.*`: objects, attributes, records (fk to the brain entity id), values, lists, list entries, views, and the interaction ledger.
  - Everything goes through the SDK. No core `$lib` imports.
- **Kernel renders the UI** (modules are functionality): the record table, board and record page are built as the kernel's declarative object/list/view renderer (`phase-upgrades.md` U2). The CRM is that renderer's first client, and Contacts, Drive tables and future modules reuse it.
- **Gaps the core must close first** (from the 12-14 codebase map):
  1. Email, Calendar and Calls report no interaction metadata with participants. They need an `interactions` port or event with addresses, direction and time (metadata only).
  2. `organisation` brain entities have no domain. They need a domain alias key.
  3. There is no generic table, board or record renderer yet (`CORE_UI_SLOTS = []`).
  4. The official-module context can emit events but not subscribe to them.
- **Contacts stays beside the CRM** (owner, §7.1):
  - **Two separate records:** the CRM keeps its own People records; the free Contacts module remains unchanged.
  - **Import and sync:** a one-off import from Contacts, and from Email's audience contacts. After that a continuous sync over the Contacts port and events, matched by email address.
  - **Identity fields sync both ways:** name, organisation, title and channels; the last edit wins per field.
  - **The rest stays where it is:** CRM fields, lists and deals live only in the CRM. Contacts' follow-up pipeline stays in Contacts.
- **Plan gate:** the plan schema (`src/lib/plan/plan.ts`, kept equal to ee's fleet `planV1`) gets a `crm: boolean` limit next to `coworkers`/`backups`.
  - **Free company:** `crm.*` refuses with `plan_limit`, and the module page shows the upgrade.
  - **Self-hosted:** no plan, so no limit.
  - **Downgrade:** never deletes anything. CRM data stays readable and exportable.

## 7. Owner decisions (2026-12-14)

1. **The CRM does not absorb Contacts.** The CRM has its own contacts (People). It imports them, or syncs them with the contacts of the email tool, and lives beside Contacts (§6).
2. **Email (and Calendar, Calls) must tell the CRM who talked to whom.** This is the interaction ledger (§3.1).
   - *Decided by me, owner may veto:* the team sees *that* and *when* a colleague talked with someone (strength, last touch, who knows them best). Content stays with the mailbox owner, and each member can exclude their mailbox.
3. **The CRM is Pro-only.** All of it; nothing is free.

## 8. Order (after the questions)

1. **C0, core gaps:** the interactions port in Email, Calendar and Calls; domains on organisations; subscribe for official modules; `crm` in the plan schema (core + ee `planV1`).
2. **C1, engine:** objects, attributes, records, lists and views, plus `crm.*` tools.
3. **C2, kernel renderer:** table, board, record page and saved views.
4. **C3, zero entry:** interaction ledger, strength, Jev auto-create, timeline.
5. **C4, AI:** AI attributes, stage suggestions, research and summaries.
6. **C5:** Contacts/Email import and two-way sync, the Pro plan gate, forecast, and export.

## Sources

- [Attio — AI](https://attio.com/help/reference/attio-ai) · [Ask Attio](https://attio.com/help/reference/attio-ai/ask-attio/chat-with-ask-attio) · [AI attributes](https://attio.com/blog/introducing-ai-attributes) · [changelog 2026](https://attio.com/changelog/2026)
- [Affinity relationship strength](https://support.affinity.co/s/article/Leveraging-your-Connections-and-Relationship-Strengths)
- [Day.ai (TechCrunch)](https://techcrunch.com/2024/06/20/ex-hubspot-exec-builds-ai-powered-crm-learns-for-you-with-4m-seed-led-sequoia) · [BVP on Day.ai](https://www.bvp.com/atlas/lessons-from-day-ais-journey-to-becoming-the-waymo-of-crm)
- [Lightfield (Contrary Research)](https://research.contrary.com/company/lightfield) · [Computer Weekly](https://www.computerweekly.com/blog/CW-Developer-Network/Lightfield-Legacy-CRM-wasnt-built-to-work-with-agents)
- [Twenty — what is Twenty](https://docs.twenty.com/user-guide/getting-started/what-is-twenty)
- [AI-native CRM comparison (inite.ai)](https://inite.ai/en/blog/ai-native-crm)
