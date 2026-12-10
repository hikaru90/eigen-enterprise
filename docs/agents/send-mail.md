# Sending email through eigenEnterprise (for agents)

One endpoint, one recipient per call: `POST /api/mail/send`. Mail goes out through
the company's Email module (Amazon SES) **immediately**, with no approval round.

**Inside an app hosted by this server** you don't handle a key at all: the owner
turns on "Allow this app to send email" on the app's page, the platform injects
`EE_API_URL` and `EE_API_KEY` into the app, and `GET /docs/send-mail.md` on the
console is the how-to (a ready `sendMail` function) to hand to the app's agent.
The rest of this page is for everything else: curl, scripts, agents elsewhere.

## The key

- The owner creates it on the **Email** module page (`/m/email`, "Create a key that
  can send mail") or on `/api-keys` with **Can send mail** ticked. That tick is the
  owner's consent to send. It can be switched off or the key revoked at any time.
- A key made on the Email page is mail-only: it cannot use MCP. On `/api-keys` both
  scopes ("MCP" and "Can send mail") are separate ticks.
- The key looks like `eigen_<hex>` and is shown once. Keep it in a secret
  (e.g. `EIGEN_API_KEY`); never put it in a prompt, a log or a repo.
- Only API keys work here. A browser session cookie gets `401`. And a key works
  only on `/api/mail/send`, `/api/mail/subscribe`, `/api/mail/to-html`, `/api/mail/analytics/*`, `/api/mail/campaigns`, Owlery's `/api/v1/*` (emails, contactBooks, domains, campaigns, analytics) and `/api/mcp`; everywhere else it is ignored.
- A key cannot grant itself (or another key) "Can send mail"; only the signed-in owner can.

## Send

```bash
curl -sS -X POST https://<console-host>/api/mail/send \
  -H "Authorization: Bearer $EIGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"to":"ada@example.com","subject":"Hello","text":"Hi Ada","idempotencyKey":"welcome-ada-1"}'
```

## Fields (JSON; unknown fields are rejected)

| Field | Required | Rule |
|---|---|---|
| `to` | yes | one email address |
| `subject` | yes | 1 to 998 characters |
| `text` | yes | non-empty plain text |
| `html` | no | HTML body; without it the text is sent as simple HTML too |
| `replyTo` | no | email address |
| `idempotencyKey` | no | 1 to 128 characters; strongly recommended |

## Responses

| Status | Body | Meaning |
|---|---|---|
| 200 | `{"id","status":"sent","to"}` | sent (or an idempotent repeat of a send) |
| 400 | `{"error":"invalid_request","fields":{...}}` | fix the named fields |
| 401 | `{"error":"unauthorized"}` | missing, wrong or revoked key, or a cookie |
| 403 | `{"error":"forbidden","message":"this key may not send mail"}` | owner has not ticked "Can send mail" |
| 409 | `{"error":"idempotency_conflict","message"}` | idempotencyKey reused with a different body, or the first send is still running |
| 429 | `{"error":"rate_limited","message"}` + `Retry-After` header | over 60 mails per minute for this key |
| 502 | `{"error":"delivery_failed","message"}` | Amazon refused; `message` says why in plain words |
| 503 | `{"error":"mail_not_configured","message"}` | the owner has not set up Email yet |

## Retry rule

Always send an `idempotencyKey`. Retry with the **same** key and the **same** body
on network errors, `429` (after `Retry-After` seconds), `502` and `503`. Within 24h the
same key returns the first result (same `id`) and never sends twice. A failed send
does not use up the key. Never retry `400`, `401` or `403` without fixing the cause.

## Add someone to a list (sign-up forms)

For a sign-up form on an app (a waitlist, a newsletter), the app's server adds the visitor to a
contact list with the same key: `POST /api/mail/subscribe` with
`{"listId":"<uuid>","email":"ada@example.com","firstName":"Ada"}` (`firstName` optional; unknown
fields are rejected). Only lists with **public sign-up** on accept contacts here, so a leaked key
cannot fill a private list. On a double-opt-in list the person gets the confirmation mail first.

- `200` `{"status":"pending"|"subscribed"|…,"created":true|false}`: `pending` means a confirmation mail is on its way; `created: false` means they were already on the list.
- `400` a bad body or an address the list refuses (`message` says why), `401` no key, `403` the key may not send mail, `404` no list with public sign-up has this id, `429` more than 300 sign-ups per key per hour (`Retry-After`).

Limit each visitor in the app itself; the key's limit is shared by everyone who uses the form.

## Read the numbers (analytics)

The same key (one with **Can send mail**) reads the mail analytics, counts only (also at Owlery's paths
`/api/v1/analytics/email-time-series` and `/api/v1/analytics/reputation-metrics`):

```bash
curl -sS "https://<console-host>/api/mail/analytics/email-time-series?days=30&kind=transactional" \
  -H "Authorization: Bearer $EIGEN_API_KEY"
curl -sS "https://<console-host>/api/mail/analytics/reputation-metrics?kind=all" \
  -H "Authorization: Bearer $EIGEN_API_KEY"
```

- Query: `days` = `7` | `30` (default) | `90`; `kind` = `all` (default) | `transactional` | `marketing`;
  `sender` = one from-address; `domain` = a sender domain. Unknown parameters get `400`.
- `email-time-series` → `{ days, result: [{ date, sent, delivered, opened, clicked, bounced, complained }], totalCounts }`
  (one point per UTC day, zeros included).
- `reputation-metrics` → `{ delivered, hardBounced, complained, bounceRate, complaintRate }` (all time, rates in
  percent of delivered mail).

## Hear what happened (webhooks)

The owner registers an https endpoint under **Email › Setup › Webhooks** and picks events (`email.sent`,
`email.delivered`, `email.bounced`, `email.complained`, `email.opened`, `email.clicked`, `contact.unsubscribed`,
`domain.verified` …). Each event arrives as a `POST` with JSON
`{ id, type, version, createdAt, data, callId, attempt }` and the headers `X-Eigen-Event`, `X-Eigen-Event-Id`,
`X-Eigen-Timestamp` and `X-Eigen-Signature: v1=<hex>` — the HMAC-SHA256 of `<timestamp>.<raw body>` with the
endpoint's signing secret (`whsec_…`, shown on the webhook's page). Check it, answer `2xx` within 10 seconds,
and dedupe on `id`: a failed delivery is retried up to 6 times with growing pauses.

## Campaigns: one email to everyone on some lists

A campaign sends one saved email (a template from Email › Templates or Marketing mail › Emails;
`templateId`) to everyone subscribed on one or more contact lists (`listIds`), now or at a set time.
It goes out in batches at the campaign's pace; nobody gets it twice (an address on two lists gets
it once), and people who unsubscribed, still have to confirm a double opt-in, or are on the
suppression list are left out. The email must contain `{{ unsubscribe_url }}`. A campaign mails whole
contact lists, so the key needs **Can send mail** and **Can manage mail** (Settings › API keys) and must
belong to the owner or an admin (Owlery's FULL permission); the ticks are the consent, no approval round.
A key limited to one sender domain sees and runs only campaigns sent from it and must name its `from`.
The same endpoints answer at Owlery's paths too: `/api/v1/campaigns`, `/api/v1/campaigns/<id>` and
`/api/v1/campaigns/<id>/schedule|pause|resume` (same bodies and answers).

| Method and path | Body / query | Answer |
|---|---|---|
| `GET /api/mail/campaigns` | `?limit=1..100&before=<createdAt>` | `{"data":[campaign…]}`, newest first |
| `POST /api/mail/campaigns` | `{"name", "templateId"?, "listIds"?, "from"?, "replyTo"?, "subject"?, "preheader"?, "batchSize"?, "batchWindowMinutes"?, "sendRate"?, "sendNow"?, "scheduledAt"?, "idempotencyKey"?}` | the campaign (a draft, or scheduled with `sendNow` / `scheduledAt`) |
| `GET /api/mail/campaigns/<id>` | | the campaign with its `stats` |
| `PATCH /api/mail/campaigns/<id>` | any create field but `sendNow`/`scheduledAt`; `null` clears an override | the campaign (draft, scheduled or paused only) |
| `DELETE /api/mail/campaigns/<id>` | | `{"id","removed":true}` (pause a sending one first) |
| `POST /api/mail/campaigns/<id>/schedule` | `{"scheduledAt"?, "batchSize"?, "idempotencyKey"?}` | the campaign, `status: "scheduled"` (now when `scheduledAt` is left out) |
| `POST /api/mail/campaigns/<id>/pause` | | the campaign, `status: "paused"` |
| `POST /api/mail/campaigns/<id>/resume` | | the campaign, `running` again (or `scheduled` if it had not started) |
| `GET /api/mail/campaigns/<id>/recipients` | `?status=pending\|sending\|sent\|suppressed\|skipped\|failed&limit=1..500&before=<updatedAt>` | `{"data":[recipient…]}`: address, status, log id, error, and when it was sent, delivered, opened, clicked, bounced, complained, unsubscribed |

A campaign: `id, name, status (draft|scheduled|running|paused|sent), templateId, templateName,
lists[{id,name}], from, replyTo, subject, preheader, scheduledAt, batchSize (mails per batch, 1–10000),
batchWindowMinutes (pause between batches, 0–1440), sendRate (mails per second, 1–100), startedAt,
finishedAt, pausedReason (why it paused itself: a reputation hold, the sender, repeated failures),
stats {total, pending, sent, delivered, opened, clicked, bounced, hardBounced, complained,
unsubscribed, suppressed, skipped, failed}`. Before the send starts, `stats.total` is who is subscribed now.

Errors: `400 invalid_request` (`fields`), `401`, `403 forbidden`, `404 campaign_not_found`,
`409 idempotency_conflict`, `422 invalid_campaign` (`message` says what the campaign lacks: an
email, lists, subscribers, an unsubscribe link; a create with `sendNow` that cannot start keeps the
draft and returns it as `campaign`), `429 rate_limited` (120 requests per key per minute). Send an
`idempotencyKey` with create and schedule: within 24h the same key returns the first answer.

## Amazon SES sandbox

A new SES account is in the sandbox: it only delivers to addresses Amazon has
verified. Sending elsewhere returns `502 delivery_failed` with Amazon's reason. The
owner either verifies the recipient in the SES console or requests production access.

## What is recorded

Every attempt is audited with the key name, the recipient, the outcome and the id;
never the key or the mail content. Campaign changes are audited with the key name and the
campaign id ("Created a campaign (via key <name>)"). Sends show in Overview recent activity as
"Sent an email to <to> (via key <name>)".

## Render without sending (`POST /api/mail/to-html`)

Turns email content into the HTML a mail client gets (Owlery's to-html), nothing is saved or sent.
Any API key (or a signed-in member) may call it.

```bash
curl -sS -X POST https://<console-host>/api/mail/to-html \
  -H "Authorization: Bearer $EIGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"format":"html","body":"<p>Hi {{ firstName }}</p>","subject":"Hello","variables":{"firstName":"Ada"}}'
```

- `format`: `owl` (a builder email's doc as a JSON string, as `email.template_get` returns it in `doc`), `mjml` or `html`.
- `variables`: the `{{ variables }}`; a missing one answers `422 render_failed` with `missing`, unless `allowMissing: true`.
- Answers `{ subject, html, text, missing, problems, issues? }`. Images of the email asset library
  (`/api/mail/assets/<id>`) come back as absolute URLs under the company's address.

