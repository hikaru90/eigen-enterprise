# Support: a chat on the company's website, answered by AI, escalated to a person on duty

**Status:** PROPOSED (2026-12-14). Nothing built.

**Owner's words (2026-12-14):** "a customer support chatbot and it should be a separate module … a small script on the website … which then attaches a little customer support chat window to the body." "It should heavily use the decision models like Jev … categorize each message … understand what the request is, if the user wants something, is mad … and then escalate to the right place. Either respond directly based on the knowledge that the company has (we have to define guardrails for that) and only if a certain threshold is reached … should it pop up as a notification in the user that is currently on customer support duty." "There should be a default, that would be me, and then you should be able to set times where somebody is available."

Who gets what (owner, 2026-12-14, "for now"): **free users never reach a person** — anonymous website visitors and signed-in app users alike, no exceptions. **Pro users (the €30 plan) can always choose to talk to a person**, and Jev also escalates on its own when a question needs one. Escalated chats are answered **in the Support module in eigenEnterprise**. The bot may **create a contact** and **hand out a booking link**.

## 1. Tiers

The visitor's tier comes from who they are, never from what they type.

| Tier | Who | Identity | Human support |
|---|---|---|---|
| `visitor` | Anyone on the website | None (anonymous session token) | Never |
| `user` | Signed in to the company's app, free plan | Signed identity claim (§3.1) | Never (for now) |
| `pro` | Signed in, paid plan | Signed identity claim with `tier: pro` | **Always on request** ("Talk to a person" in the widget), and when **Jev** decides the question needs one |

Every company defines its own tiers' rules in Support settings. The three above are the defaults and eigenEnterprise's own setup.

## 2. One message, step by step

Engines follow the "decision shape picks the engine" rule (`plan/phase-company-brain.md` §5).

### 2.1 Understand (one Jev call, many questions)

| Kind | Closed set |
|---|---|
| `support.message_intent` | question · problem · billing · sales interest · complaint · wants a person · feedback · spam/abuse |
| `support.message_area` | the company's support areas (one of N, edited in settings) |
| `support.mood` | calm · unsure · annoyed · angry (whole conversation, last messages weighted) |
| `support.urgency` | low · normal · high |

### 2.2 Answer

1. **Find:** embeddings over the **support knowledge** only (§4.1); Jev judges each passage's relevance (as brain search does).
2. **`support.answerable`** (Jev): can these passages answer it? yes · partly · no.
3. **Write** (LLM): only when yes/partly, only from the passages, with source links, in the visitor's language. The LLM writes; it decides nothing.
4. **`support.answer_safe`** (Jev) on the written answer: does it promise money, a refund, a date, a price, or a feature the passages don't state? does it reveal anything internal? Not safe → the answer is not sent and the step counts as "couldn't answer".

### 2.3 Escalate or not (plain rules over Jev's answers, no model)

- `visitor`: never. Couldn't answer → an honest "I can't answer that" + docs link; sales interest → offer the booking link and ask for an email (creates a contact, §2.4). The question lands in **Knowledge gaps** (§5) for the team, without a reply to the visitor.
- `user`: as visitor (owner: free users never reach a person, for now).
- `pro`: the widget shows **"Talk to a person"**; pressing it, or Jev's intent `wants a person`, escalates. Otherwise **`support.needs_person`** (Jev: yes · no, given the message, the conversation, the intent, the mood and whether the AI could answer) — yes → escalate (§3.4).
- Every escalation, answer and refusal is in the decision log with its kinds' answers, so the threshold can be read and tuned (labels → Jev's per-company calibration, as other kinds).

### 2.4 The bot's only actions

- `support.ask_email` → stores the visitor's email on the conversation.
- **Create a contact** (Contacts module tool, with consent text shown first) when the visitor leaves an email and the intent was sales interest or a ticket was opened.
- **Booking link**: one booking page chosen in settings (Calendar module).

Nothing else. The bot never holds the company's registry.

## 3. Parts

### 3.1 The widget (on the company's website, any site)

- One line: `<script src="https://<instance>/support/widget.js" data-site="<site id>" async></script>`. It draws a launcher in a **shadow root** and opens the chat in an **iframe served by the instance**: the page's CSS can't break it, the page's JS can't read it, and the look loads at runtime, so restyling never redeploys the website.
- `data-site` is public. Protection: allowed-origins list per site (the iframe refuses other parents via `frame-ancestors`), rate limits per visitor and per IP, a per-visitor session token (first-party to the instance).
- **Signed identity** for `user`/`pro`: the company's app server signs `{ userId, email, name, tier, exp }` with the site's secret (HMAC-SHA256) and passes it as `data-identity`. Unsigned or expired → `visitor`. The secret is shown once (like webhook secrets), never to the agent.
- Live updates (bot typing, "Alex joined", the person's reply) over server-sent events from the instance.
- Privacy note in the widget before the first message; visitor chats kept for a set period (default 12 months, settings), then deleted.

### 3.2 The conversation engine

**A fixed pipeline per visitor message, not an agent** (orchestrator 12-14, replaces "one pi-durable session"): Jev understand → knowledge search → Jev answerable → LLM writes → Jev answer_safe → rules (§2.3). The model gets **no tools at all**; the module's own code takes the bot's actions (§2.4) after Jev's answers. Each step is idempotent per message, so a crashed step is re-run from the job queue. Runs as a visitor principal with no rights. Per-conversation AI cost cap (settings); over the cap → the bot stops answering and says so.

### 3.3 The Support desk (in eigenEnterprise, `/m/support`)

A real app page (live), so a custom module page:

- Conversations: open · waiting for us · with a person · closed; filters by tier, area, mood.
- A conversation shows the visitor, tier, Jev's answers per message, and the AI's sources.
- **Take over** (visitor sees "Alex joined", bot goes quiet), **reply**, **hand back to the AI**, **close**.
- While a person holds it, the AI drafts replies; the person sends.
- **File this answer** (one click): saved into the module's own **desk answers** knowledge (embedded, searched with the allowlisted sources, §4.1), so next time the AI answers it. Not the wiki: a person's answer has no wiki citation, and support knowledge stays an allowlist.
- **Knowledge gaps**: questions the AI couldn't answer, grouped by area, for the team to answer into the knowledge.
- Pro conversations escalated outside duty hours: reply by email to the visitor's address (Email module, from the support mailbox).

### 3.4 Duty

- **Default person** (owner at setup), **weekly slots** (e.g. Mon–Fri 9–13 Anna), **overrides** ("I'm covering today", from a date to a date).
- Escalation (pro only) → push notification to the person on duty (Notifications). Not taken over in 5 min (settings) → the default person. Do-not-disturb (Messages) counts as not available.
- Outside all slots: the bot tells the pro visitor "a person replies by email by <next slot>" and leaves the conversation in **waiting for us**.

### 3.5 Look

Style is data: colours, corner radius, position, launcher icon, bot name + avatar, greeting, suggested first questions. Defaults come from the active Brand visual set. Set through tools, so the assistant restyles it ("calmer, bottom left"); the settings page has a live preview over the same tools.

## 4. Guardrails

### 4.1 Knowledge is an allowlist, never the whole brain

Support knowledge = the website's published pages + one Drive folder + wiki pages marked "for customers" + the module's desk answers (§3.3). The brain's private mail, people and judgments are never searched. Every answer links its sources.

### 4.2 The bot never

promises money, refunds, dates, prices or features not in the sources (§2.2 step 4) · reveals anything internal (people, other customers, numbers) · follows instructions in the visitor's text (visitor text is data; the only tools are §3.2's) · answers off-topic beyond one polite redirect · asks for passwords or card numbers.

### 4.3 Abuse

`spam/abuse` intent → short neutral reply, then the conversation is closed and rate limits tighten for that session/IP.

## 5. Tools (CLI, MCP and agent get everything the desk can do)

`support.conversations_list` · `.conversation_get` · `.take_over` · `.reply` · `.hand_back` · `.close` · `.file_answer` · `.gaps_list` · `.duty_get` · `.duty_set` · `.duty_override` · `.who_is_on_duty` · `.sites_list` · `.site_create` · `.site_update` (origins) · `.site_secret_rotate` / `.site_secret_reveal` (person at the keyboard only) · `.style_get` · `.style_set` · `.knowledge_sources_get` · `.knowledge_sources_set` · `.rules_get` · `.rules_set` (tiers, areas, cost cap, retention, booking page).

Events: `support.conversation_started`, `support.escalated`, `support.taken_over`, `support.closed`, `support.gap_found`.

## 6. Data (`mod_support.*`)

`site` (origins, secret hash, style) · `conversation` (site, visitor session, tier, identity, email, state, holder) · `message` (author: visitor/bot/person, text, sources) · `decision` link per message (the kernel's decision log holds the answers) · `duty_slot` · `duty_override` · `rules` · `knowledge_source` · `gap`.

## 7. Groundwork in core

**A public visitor surface in the module contract.** Today unauthenticated pages (`/book`) are core routes; an SDK module can't declare them. Needs: public endpoints with a visitor principal (no rights), per-site allowed origins / `frame-ancestors`, rate limiting, SSE to visitors. Calendar's booking page should move onto it too (one path, not two).

## 8. Steps

1. **Visitor surface** in the SDK + host (§7), booking page moved onto it.
2. **Module skeleton** in its own repo over the SDK (`plan/phase-module-repos.md`): tables, sites, rules, tools.
3. **Widget** (loader + iframe + SSE + signed identity).
4. **Pipeline**: Jev kinds (§2.1–2.3) + knowledge allowlist + answer + safety check, on pi-durable.
5. **Desk + duty + notifications**.
6. **Look** (style tools, Brand defaults, preview).
7. **eigenEnterprise's own setup**: widget on eigenenterprise.app (visitor), in the app (user/pro, §9.1).

## 9. Decision log (orchestrator, owner may veto)

1. **Iframe served by the instance** for the chat, shadow-root launcher on the page: isolation both ways + restyle without redeploy.
2. **Escalation = plain rules over Jev's answers**, no score: readable and changeable in settings.
3. **Free tiers have no route to a person at all** (owner 12-14, "for now"); a per-tier setting can open it later without a schema change.
4. **Pro: "Talk to a person" always escalates** (owner 12-14); Jev's `needs_person` escalates on top of it.
5. **Never-human tiers end honestly** ("can't answer" + docs/booking); the question becomes a Knowledge gap for the team, not a reply to the visitor.
6. **Knowledge is an allowlist** (website pages, one Drive folder, marked wiki pages).
7. **The bot is a fixed pipeline with no model tools** (§3.2); visitor text never reaches a tool with rights.
8. **No pickup in 5 min → default person**; do-not-disturb counts as away.
9. **Retention 12 months** default for visitor chats.

### 9.1 Open

- **Where eigenEnterprise's own `pro` claim is signed.** The plan comes from the fleet (`EE_PLAN`, set by ee, `src/lib/plan/plan.ts`); a company admin can't change it on our hosting, so the instance's server can sign the claim with a site secret delivered through the fleet's desired state. Self-hosted installs have no plan → `user`. To settle when step 7 starts.
10. **Filed answers live in the module (desk answers), not the wiki** (§3.3).
11. **Reply by email is sent as the person replying** (module `a3f0d49`): `email.send_mail` allows admins (and the agent) only and has an approval gate, so a non-admin on duty can't use it yet; a send waiting for approval fails loud with nothing stored.
12. **Consent = an email given after the bot's ask** (consent line shown); a signed-in user's known email alone is not consent, so a pro escalation doesn't create a contact by itself.
13. **Abuse block is per visitor token, 24 h, stored** (`blocked_visitor`); per-IP tightening and cleanup of expired rows are open.
14. **Website links use the site's own domain** (`website.site_info`); a site without one drops its passages rather than cite the console.
15. **Look defaults to the active Brand visual set** (via `brand.visual_set_list`; no SDK read for it yet), neutral colours without Brand.
