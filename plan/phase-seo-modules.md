# Search data: a Search Console module and a DataForSEO module

**Status:** SEO module (Search Console + Bing, §2.2) on `main`, not released. Search Console module BUILT on branch `t3/search-console-module` (2026-12-09, not merged, not released; as built: §2.1). DataForSEO: PROPOSED, nothing built. The shape may still change (owner: "it's subject for change").

**Owner's words (2026-12-09):** "we kind of need a little database for SEO and for GEO … which subpages we have, which queries are being searched on Google, what we rank on, what the click-through rate is, total impressions … average position." DataForSEO "should be its own distinct module in the app store or the modules hub". "We wouldn't resell anything, the people would have to include their own account."

**Needs:** `plan/phase-module-tables.md` (module tables) first.

## 1. Two separate modules

| | Search Console | DataForSEO |
|---|---|---|
| **Kind** | Official module | Module in the Module hub, built through the company-modules path (the first real hub module from us) |
| **Data** | Our real numbers from Google: clicks, impressions, CTR, average position, per page, query and day | The outside view: rank for chosen keywords, search volume, competitors, **GEO** (are we mentioned or cited by ChatGPT, Perplexity, Gemini) |
| **Account** | The company's own Google sign-in, read-only (`webmasters.readonly`) | The company's own DataForSEO login, as a module secret. eigenEnterprise resells nothing. |
| **Cost** | Free (Google charges nothing for the API) | Paid by the company to DataForSEO, pay per use, $50 minimum top-up |
| **Tables** | `mod_search_console.*` | `mod_dataforseo.*` |

Neither module needs the other. A combined view comes from the tools: the agent and the CLI read both. A shared SEO module above them can come later if it turns out to be needed.

The Website module stays as it is. Both modules read our pages through the Website tools, not its tables.

## 2. Search Console module

- **Tables:** `property` (which Search Console property, sign-in, last sync), `page` (every known URL, linked to our page when it is one of ours), `daily` (day × page × query, optional country/device: clicks, impressions, position).
- **Stored, not stored:** clicks and impressions are stored, CTR is calculated from them (an average of CTRs is wrong). Position is weighted by impressions when combined.
- **Sync:** daily, re-pulling the last 3 days (Google still changes them); a one-time backfill of 16 months (Google keeps no more, so from then on our history is longer than Google's).
- **Page totals and query rows are stored separately.** Google hides rare queries, so the query rows do not add up to a page's total.
- **Tools:** `search_console.connect`, `.sync_now`, `.top_queries`, `.page_report`, `.changes` (what rose or fell). Settings page with "Connect Search Console". (As built: §2.1.)
- **Google sign-in:** the authorization code + PKCE + refresh code in `modules/calendar/sync/oauth.ts` moves into `@eigen/host`, so every module can connect an account.
- **Google review:** the scope is, as far as known, "sensitive", not "restricted": the review is free but takes days to weeks. Until then the sign-in shows "unverified app" and has a user cap. Fine for Kindred first.

### 2.1 As built (2026-12-09)

- **Official module** `modules/search-console` (release.json 0.1.0, mount `/m/search-console`), off until a company switches it on.
- **Tables** (`migrations/0001_init.sql` + journal, run by the kernel as role `mod_search_console` into its own schema): `property`, `page`, `daily_page` (page totals, dimensions page,date) and `daily_query` (page,query,date[,country][,device]). The plan's one `daily` table became two, because page totals and query rows are stored separately (above). `property.sync_requested_at` holds sync_now's request.
- **Store:** `db-store.ts` (Postgres, on `ctx.db()`) and `memory-store.ts` pass one shared spec (`store-contract.ts`); the Postgres one runs as the module role on the test DB (`db-store.pg.spec.ts`). `replaceDay` deletes and re-inserts both daily tables of the day in one transaction; sums are Σclicks, Σimpressions, Σ(position × impressions).
- **Google sign-in:** the host OAuth service (S5): `ctx.oauth.client('search-console', { providers: { google: { scopes: [webmasters.readonly] } } })`. The admin who connects owns the grant; every property they add reads through it: `property.connection_id` = `google:<owner id>` (`connection.ts`), the access token comes from `accessToken(owner, 'google')`. Disconnecting deletes the grant and keeps the numbers; its properties then show "not connected" and their syncs fail loud until someone connects again.
- **Tools (10):** `search_console.status`, `.connect` (returns Google's sign-in URL), `.sites` (properties the signed-in account sees, asks Google), `.add_property` (only a site that account sees and is verified for), `.disconnect`, `.sync_now`, `.top_queries`, `.top_pages` (added: the page needs it, every read has a tool), `.page_report`, `.changes`. connect / sites / add_property / disconnect are admin-only; the reads and sync_now are for members.
- **Sync runs only in the background.** `search_console.sync_now` records a request on the property and returns (`queued`, or `running` when one is under way). The module's own tick (official.ts `start()`, every minute, outside any request; the same pattern as recap and repos, no new mechanism) runs every due property: never synced (a property just added starts its 16-month backfill), asked for, or no sync yet on Google's current day (daily; a failed sync is tried again the next day or at once with sync_now). `beginSync` is one UPDATE, so both blue/green slots never sync the same property at once.
- **Page** `/m/search-console`: Connect, the signed-in account with Disconnect, the properties to add, the property's stored days, last sync and status with Sync now, and the last 28 days' top queries and top pages (clicks, impressions, CTR, position). A client of the tools only (run through the kernel registry as the signed-in member); plain markup, waiting for the owner's look review before component tests.
- **Not built:** linking URLs to the Website module's pages (`page.website_page_id` stays empty), removing a property, choosing country/device on the page (the tool takes them), sitemaps.

### 2.2 Bing as a second engine: the module becomes "SEO" (2026-12-10, on `main`, not released)

Owner (2026-12-10): "i want a seo module where i see the google search console results and the bing search results too." The Search Console module grows a second source instead of a new module; its id stays `search-console` (schema, tools, URL unchanged), its display name is now **SEO**, version 0.2.0.

- **Bing sign-in = API key**, not OAuth: an admin creates a key in Bing Webmaster Tools → Settings → API access and pastes it on the page (`search_console.bing_connect` checks it with `GetUserSites` first; a refused key is stored nowhere). One key per company.
- **Key storage:** new host surface `ctx.secrets` (`src/lib/module-host/secrets.ts`): `sealer(moduleId)` → `seal/open`, AES-256-GCM from `TENANT_MASTER_KEY` (own purpose label), bound to module id + secret name; the host stores nothing, the module keeps the sealed string in its own `bing_connection` table.
- **Tables:** `migrations/0002_bing.sql`: `property.engine` ('google' | 'bing'), unique index (engine, site_url), `bing_connection`. Bing rows live in the same `daily_page` / `daily_query` tables, each on the day Bing dates it (Bing reports in coarser periods, ~weekly, and keeps about 6 months; never split into days). Position = `AvgImpressionPosition` (Google's position is impression-weighted too).
- **Sync:** same background tick; Bing = `GetPageStats` for page totals, then `GetPageQueryStats` per page (`GetQueryStats` has no page, so it is in the client but unused).
- **Tools:** new admin `search_console.bing_connect {apiKey}`, `.bing_sites`, `.bing_disconnect` (keeps the numbers). `add_property` takes `engine` (absent = google, the only engine before). `top_queries`, `top_pages`, `page_report`, `changes`, `sync_now` take optional `engine`; outputs carry it; ambiguous siteUrl/engine is refused naming the choices. `status` gains `bing` and `engine` per property.
- **Page** `/m/search-console`, titled SEO: switch Google | Bing | Both (`?engine=`). Bing: paste key / who connected + Disconnect, verified sites to add, properties with Sync now, top queries + pages. Both: a Google and a Bing property on the same host side by side (queries and pages: clicks, impressions, position per engine, dash where one engine has no row, never summed). Words in en + de messages. Waits for the owner's look.
- **Known limit (expand/contract):** the old `UNIQUE (site_url)` stays, because 0.1.0 inserts with `ON CONFLICT (site_url)` and may still run against this schema (blue/green, rollback). So one exact site URL can be on one engine only; Google's usual `sc-domain:` property and Bing's `https://…/` differ, so Both works for the common case. Lifting it is a later `-- ee:contract` migration dropping `property_site_url_key`.
- **Unverified against the real API:** how `GetPageQueryStats` wants its `page` parameter (the client follows Microsoft's JSON sample: a quoted string), Bing's error body and status codes, the `/Date(ms-0700)/` day reading. First real connect on Kindred's site settles these.

## 3. DataForSEO module

- **Tables:** `keyword` (what to track), `rank` (day × keyword × engine: position, our URL), `volume` (monthly search volume), `geo_check` (question, AI engine, mentioned or not, cited URL, how we are described), `raw` (responses kept so the same request is not paid twice), `spend` (each request's cost).
- **APIs used:** SERP (rank), Keywords Data (volume), AI Optimization: LLM Responses, LLM Mentions and LLM Scraper (GEO). LLM Responses is allowed: DataForSEO makes those model calls on the company's own account, eigenEnterprise sends no model call, so the gateway rule does not apply (owner, 2026-12-09). Its cost shows up in `spend` like every other request.
- **Spending:** a monthly limit in the module's settings; every request's cost is recorded and shown next to AI usage. No limit set = nothing runs (same rule as AI on hosted plans).
- **Tools:** `dataforseo.track_keywords`, `.rankings`, `.volumes`, `.geo_questions_set`, `.geo_results`, `.spend`.
- **Example cost, small company:** 200 keywords daily ≈ $3.60/month; volumes a few cents; 50 GEO questions weekly ≈ $20–30/month (AI product prices checked only as "starting at").

### 3.1 As built (2026-12-09, branch `t3/dataforseo-company-module-1`, not merged or released)

- **A company module, not an official one:** `company-modules/dataforseo/` at the repo root, a complete module folder (module.yaml, Apache-2.0 LICENSE, code, tests, `migrations/0001_dataforseo.sql`, vendored SDK as `modules.scaffold` writes it). No convention for company-module source in this repo existed (official modules live in `modules/<id>/`, the hello fixture in `contracts/fixtures/modules/`), so the folder is new. Its repo-side checks are `company-modules/dataforseo.spec.ts` (added to `vitest.config.ts`).
- **Secrets:** `DATAFORSEO_LOGIN`, `DATAFORSEO_PASSWORD` (the company's own account, HTTP Basic). **Network:** `permissions.network: ['api.dataforseo.com:443']`, plain `fetch` (injected in tests). Until ee + the manifest parser accept host:port entries, the parser refuses the manifest ("must be [] in v1"); that is the only failing check.
- **Tables:** `keyword`, `rank` (day × keyword × engine), `volume` (keyword × month), `geo_question`, `geo_check` (question × engine × ISO week), `raw` (answers by request hash), `spend` (each request's cost), plus `serp_task` (posted SERP tasks not yet collected; needed so the module only collects its own tasks from an account's shared `tasks_ready` list). Settings (monthly limit, target domain, SERP depth, GEO engines, LLM Responses model) in data.* `settings.json`.
- **Endpoints** (paths and shapes checked against docs.dataforseo.com, the docs' example answers kept as fixtures): SERP Google organic standard queue `task_post` → `tasks_ready` → `task_get/regular/{id}`; Keywords Data `google_ads/search_volume/live`; AI Optimization `chat_gpt/llm_scraper/live/advanced`, `llm_mentions/search/live` (platform google), `chat_gpt/llm_responses/live` (opt-in, needs a model name). Any top-level `status_code` other than 20000 is an error; a task code other than 20000 (20100 "Task Created." for task_post) too, with its cost recorded.
- **Spending guard:** nothing is sent while no limit is set (`spending_limit_unset`); a paid request is refused once month-to-date spend ≥ limit (`spending_limit_reached`). **Decision:** `tasks_ready` and `task_get` (free per the docs) are not refused at the limit, so tasks already paid for are still collected; they still need a limit set and their cost is recorded. One request can pass the limit by its own cost.
- **Not paid twice:** a request's hash covers method, path, body and its period (day for ranks, month for volumes, ISO week for GEO); `raw` answers a repeat. Each job also skips what its period already has.
- **Schedule:** one hourly timer in the module process (`src/runner.ts`): collect every tick, ranks once a UTC day, volumes once a UTC month, GEO once an ISO week; a period is marked done in data.* `schedule.json` only when its job succeeded. `run_now` queues on the same line. Tools: `settings_get/settings_set` (admin), `keywords`, `track_keywords`, `untrack_keyword`, `rankings`, `volumes`, `geo_questions`, `geo_questions_set`, `geo_results`, `spend`, `run_now` (two read tools added: `keywords`, `geo_questions`).
- **Measured, structure only:** rank = first `organic` result whose DataForSEO `domain` is the target or a subdomain (DNS labels); GEO `cited` = a DataForSEO-listed source on the target; GEO `mentioned` = a DataForSEO-listed brand entity carries a URL on the target, else **null**. LLM Mentions and LLM Responses list no brand URLs, so `mentioned` is null there; matching the company's name in the answer text would be a judgement, so it is left out (owner: no substring matching). For Google AI Overview the module takes DataForSEO's item whose question equals ours (trimmed, lower case); none = `no_data`. "How we are described" (§3 above) is not built: it needs a judgement.
- **Not built:** web_search location for LLM Responses (DataForSEO wants an ISO country, questions carry a location code); showing spend next to AI usage in Settings (needs a host surface for company modules).

## 4. Order

1. Module tables (`phase-module-tables.md`).
2. Search Console module, on Kindred's site.
3. DataForSEO module, built as a company module and published to the Module hub.

## 5. Decisions

- **S1** Search Console and DataForSEO are two separate modules; DataForSEO is not part of another SEO module (owner).
- **S2** Every company uses its own Google and DataForSEO accounts; eigenEnterprise resells nothing (owner).
- **S3** All search data in Postgres module tables, no SQLite (owner).
- **S4** DataForSEO LLM Responses is used: the calls are DataForSEO's, on the company's account, not ours (owner).
- **S5** Google sign-in becomes a host service for every module (owner: yes).
- **S6** DataForSEO runs only once the company set a monthly spending limit (owner: fine).
