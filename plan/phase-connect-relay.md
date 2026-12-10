# One-click Connect: eigenEnterprise's own Google / Microsoft app through a sign-in relay

**Status:** APPROVED by the owner 2026-12-10 ("write the plan, start on it"). R1 + R2 built on `main` (not released, not run). R3 waits for the owner (Google / Microsoft app registration). R4 later.

**Owner's words (2026-12-10):** "when you click on connect the calendar [in Notion], it just takes you to the login page of Google … people won't go into the Google Cloud … There has to be a more user-friendly way to connect the search console and also connect the calendar … and also connect the email module." Then: "How do we make that data secure? Is it even possible to make it EU routing only or EU servers only?"

## 1. Idea

Like Notion: **eigenEnterprise registers one Google app and one Microsoft app** (verified by Google / Microsoft once). A person clicks *Connect Google*, sees Google's own sign-in and "eigenEnterprise wants to …", clicks Allow, and is back. Nobody opens Google Cloud.

Notion lives at one address; every eigenEnterprise company lives at its own. Google and Microsoft only return people to redirect addresses registered in advance on a domain we own. So one **sign-in relay** at a fixed address on the makers' instance receives the provider's answer and hands the result to the company's instance. It is a hub like the Make-a-wish hub, the Module hub and the Product-signals hub: a core module (`connect-hub`), active only on the makers' instance, reached by installs through their existing signed install identity (`contribute.install-identity`, `CONTRIBUTE_HUB_URL`).

The company's own app (Settings → Sign-in apps, built 2026-12-10) stays: a company that wants nothing from the makers uses its own. If a provider has an own app set, it is used; otherwise the makers' relay. Settings → Sign-in apps says which one is in use, per provider.

## 2. Security model

- **Data never passes the relay.** Calendar events, Search Console numbers, mail: the instance calls Google / Microsoft directly with the access token. The relay only handles sign-in and token refresh.
- **Split knowledge.** A refresh token issued to our app only works together with our client secret. The instance stores refresh tokens (sealed, as today) but never has our secret; the relay holds the secret and stores no tokens. A stolen instance database or a stolen relay alone yields nothing usable.
- **Relay keeps nothing.** Handoff rows (code exchanged → tokens waiting for the instance) are sealed at rest, single use, deleted on redeem, swept after 2 minutes. Refresh is pass-through and stateless. No token, code or secret is ever logged; the relay logs install id, provider and outcome only.
- **Bound to the install.** Every machine call is signed by the install's key; a handoff can only be redeemed by the install that started it. The browser carries only an opaque handoff id.
- **Fixed scopes.** The relay offers only the scopes the makers' app is verified for (allowlist on the relay); anything else is refused.
- **EU.** The relay runs on the makers' instance, hosted in the EU. The data itself stays where it already is (Google: global APIs, no EU-only option for third-party apps; Microsoft: EU Data Boundary for EU business tenants). The relay adds no new place where data sits.
- **Dependency, stated plainly.** Access tokens live about an hour; only the relay can refresh them. If the relay is down, connections pause (fail loud: "Refreshing through eigenEnterprise's sign-in failed …") until it is back; nothing is lost. A company that cannot accept that uses its own app.

## 3. Wire contract (relay ⇄ instance)

All `/api/hub/connect/*` machine routes are signed exactly like the other hub routes (`modules/contribute-hub/http.ts` plumbing, install signature), answer 404 while `connect-hub` is off.

| Route | Caller | Body → Answer |
|---|---|---|
| `POST /api/hub/connect/start` | install (signed) | `{ provider: 'google'\|'microsoft', scopes: string[], returnTo: string }` → `{ authorizationUrl, expiresAt }`. `returnTo` = the instance's `<origin>/api/oauth/<provider>/relay`. The relay keeps a state row (install id, provider, scopes, returnTo, its own PKCE verifier; TTL 10 min) and builds the provider URL with `redirect_uri = <relay origin>/api/hub/connect/<provider>/callback`. Scopes outside the allowlist → 400 `scope_not_offered`. |
| `GET /api/hub/connect/<provider>/callback?code&state` | browser (from provider) | Relay exchanges the code with its secret + verifier, seals the token answer into a handoff row (TTL 2 min), deletes the state, redirects the browser to `returnTo?handoff=<id>`. Provider error / unknown state → a plain error page, nothing stored. |
| `POST /api/hub/connect/redeem` | install (signed) | `{ handoff }` → `{ provider, accessToken, refreshToken, expiresAt, scopes, account }` (account = the signed-in address from the id token / userinfo). Single use; only the install that started it; deleted on read. |
| `POST /api/hub/connect/refresh` | install (signed) | `{ provider, refreshToken }` → `{ accessToken, expiresAt, refreshToken? }` (Microsoft rotates refresh tokens; the new one is returned). Stateless. A provider `invalid_grant` → 409 `grant_revoked`. |
| `GET /api/hub/connect/offer` | install (signed) | `{ providers: [{ provider, scopes: string[] }] }`: what the relay can sign in for right now (configured providers × allowlist). |

The relay's own client id/secret are the makers' instance's resolved Google / Microsoft app (its Settings → Sign-in apps or env), so there is one place to paste them. The relay's redirect URIs (`/api/hub/connect/google/callback`, `/api/hub/connect/microsoft/callback`) are added to that app.

## 4. Instance side

- **Which way, per provider:** own app configured → own; else relay when `CONTRIBUTE_HUB_URL` is set, the install is registered and the relay offers the provider with the needed scopes; else not available, with the reason. `oauth.client(...).providers()` and `settings.oauth_apps_get` report `via: 'own' | 'relay' | null` and the reason.
- **Grants remember their way:** `oauth_grants.via` ('own' | 'relay', existing rows = 'own'). Refresh goes the way the grant came; a relay grant is never refreshed with an own app or the reverse (switching ways means connecting again, said on the page).
- **Start:** `start()` with via relay calls `/start` (signed) and returns the relay's authorization URL; the instance keeps its own state row as today (returnTo, owner, module) keyed so the relay callback finds it.
- **Callback:** new route `/api/oauth/[provider]/relay?handoff=…` (signed-in person, same checks as today's callback): redeem (signed), store the grant (sealed) with `via = 'relay'`, return to the module page.
- **Refresh:** `accessToken()` for a relay grant calls `/refresh` (signed); a rotated refresh token is stored; `grant_revoked` marks the grant as needing a new connect (existing behaviour for revoked grants).
- **Settings → Sign-in apps:** per provider shows "Using eigenEnterprise's sign-in (no setup needed)" or "Using your own app"; the own-app form moves under "Use your own app instead" (collapsed).

## 5. Steps

- **R1 relay (hub side):** `connect-hub` core module (internal, off by default; on only on the makers' instance), tables `connect_hub_state`, `connect_hub_handoff` (`drizzle/0268_connect_hub.sql`), the five routes, scope allowlist, sweeper, tools `connect_hub.status` (admin: providers offered, redirect URIs to register, counts of starts/redeems/refreshes per day — no tokens) .
- **R2 instance side:** §4 (`drizzle/0269_oauth_grant_via.sql`), relay client over the install identity, the relay callback route, Settings → Sign-in apps mode display, SEO + Calendar pages need no change beyond the messages already pointing at Settings.
- **R3 owner steps (only the owner can do them):** a Google Cloud project "eigenEnterprise" under the makers' account; consent screen with the eigenEnterprise domain verified in Search Console, privacy policy + homepage on that domain; scopes `openid email calendar.events webmasters.readonly`; Web client with the relay callback URIs; paste it in the makers' instance Settings → Sign-in apps; switch `connect-hub` on. Submit for verification (sensitive scopes: demo video per scope, a few weeks). Until verified: up to 100 test users, Google shows an "unverified app" screen; fine for Kindred. Microsoft: multi-tenant app registration, publisher verification (Microsoft partner id), redirect URIs, `offline_access User.Read Calendars.ReadWrite`.
- **R4 later:** Bing Webmaster through the relay (Bing's own OAuth) instead of the pasted key; Gmail inbox connect only after an owner decision on Google's restricted-scope yearly security assessment (CASA); Outlook mail via Microsoft Graph has no such assessment.

## 6. Decisions

- **C1** One makers' app per provider + a relay; data never through the relay (owner, 2026-12-10).
- **C2** The relay is a hub module on the makers' instance (like contribute-hub), not eigenEnterprise Cloud.
- **C3** Own app wins when set; otherwise the relay. Shown in Settings, never silent.
- **C4** Pass-through refresh (relay holds the secret, instance holds the tokens), no token storage on the relay beyond the 2-minute sealed handoff.
- **C5** Dedicated neutral relay URL `https://connect.eigenenterprise.app` via `CONNECT_RELAY_URL` (`ee` flag `--connect-relay <origin|off>`), decoupled from `CONTRIBUTE_HUB_URL` (owner, 2026-12-10: `os.cerberusblue.com` is a company instance and must not be the relay/hub; all company traffic relays through `connect.eigenenterprise.app`). Installs register their Ed25519 key directly at `<CONNECT_RELAY_URL>/api/hub/register`, and `/api/hub/register` answers whenever either `contribute-hub` or `connect-hub` is active so the relay can run standalone.

## 7. As built (2026-12-10, R1 + R2 on `main`, nothing run yet)

- **Relay:** core module `connect-hub` (off by default), tables `connect_hub_state`, `connect_hub_handoff`, `connect_hub_daily` (`drizzle/0268_connect_hub.sql`; all excluded from the company export), routes under `src/routes/api/hub/connect/`, sweeper `src/lib/server/job-queue/connect-hub-tick.ts`, tool `connect_hub.status`. PKCE verifier and handoff payload sealed (`relaySeal`, bound to row + install). Additions to §3: `refresh` takes optional `scopes`; `returnTo` may carry its own query (path is checked); 503 `not_offered` when the makers' app is not set, 502 `upstream` for other provider refusals; identity scopes always added at start; every failed redeem (wrong install, used, expired) answers the same 404 and a wrong-install try does not burn the handoff.
- **Instance:** `src/lib/server/oauth/relay.ts` + `relay-live.ts` (signed over the Contribute install identity), `oauth_grants.via` + `oauth_states.via` (`drizzle/0269_oauth_grant_via.sql`), route `/api/oauth/[provider]/relay`, offer cached 5 minutes (failures never cached). An own app in conflict does not fall over to the relay: unavailable, the conflict is the reason. `providers().configured` now means "people can connect" (own or relay), so Calendar and SEO light up Connect without changes. Settings → Sign-in apps shows the way in use; the own-app form sits under "Use your own app instead".
