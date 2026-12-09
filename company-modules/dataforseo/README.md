# DataForSEO

Search ranks, search volume and AI answers (GEO) for your domain, from
[DataForSEO](https://dataforseo.com) on **your own DataForSEO account**: you pay DataForSEO
directly, eigenEnterprise resells nothing.

Module code is open source (Apache-2.0) and shared with eigenEnterprise: everything in this folder is published when it is deployed. Never put secrets, customer data or anything private in code — secrets go in permissions.secrets (an admin sets their values), real data goes in the module's own tables, small settings in data.*.

## Set up

1. An admin sets the two secrets `DATAFORSEO_LOGIN` and `DATAFORSEO_PASSWORD` (app.dataforseo.com → API Access).
2. `dataforseo.settings_set` with `monthlyLimitUsd` and `targetDomain`. **Nothing is sent to DataForSEO until a monthly limit is set.**
3. `dataforseo.track_keywords` and `dataforseo.geo_questions_set`.

## What runs

A timer in the module ticks every hour (company modules have no cron):

| Job | When | DataForSEO endpoint |
|---|---|---|
| ranks | once a day | SERP Google organic, standard queue: `task_post`, then `tasks_ready` + `task_get/regular` |
| volumes | once a month | Keywords Data, Google Ads `search_volume/live` |
| geo | once an ISO week | AI Optimization: LLM Scraper (ChatGPT), LLM Mentions (Google AI Overview), LLM Responses (opt-in, a model you choose) |

`dataforseo.run_now` queues jobs right away; outcomes show in `dataforseo.settings_get` (`lastRuns`).

## Money

- Before every paid request: refused when no limit is set or this month's recorded spend reached it. One request can pass the limit by its own cost.
- Every answer's `cost` goes into `spend` (`dataforseo.spend`).
- Answers are kept in `raw` by request hash and period, so the same request in the same day/month/week is never paid twice.

## What is measured, and how

- **Rank:** the first `organic` result whose domain, as DataForSEO reports it, is the target domain or a subdomain of it. Paid and featured results do not count. Not in the checked depth = no position.
- **GEO `cited`:** a source DataForSEO lists for the answer is on the target domain.
- **GEO `mentioned`:** a brand entity DataForSEO lists carries a URL on the target domain; **null** when DataForSEO lists no brand URL (LLM Mentions and LLM Responses never do). The answer text is never searched for the company's name: deciding that would be a judgement the module does not make.

## Files

- `module.yaml` declares the tools, secrets and the one host the module reaches (`api.dataforseo.com:443`).
- `index.ts` runs the module; `src/` holds the client (`api.ts`), the guard and cache (`gateway.ts`), the jobs, the schedule (`runner.ts`), the tools and the stores.
- `migrations/0001_dataforseo.sql`: the tables `keyword`, `rank`, `volume`, `geo_question`, `geo_check`, `raw`, `spend`, `serp_task`.
- `test.ts` runs `tests/` against DataForSEO's documented example answers (`fixtures/`), with no network and no database.
- `vendor/eigen-sdk/` is the vendored SDK; do not edit it.
