# Google and Microsoft sign-in for modules: OAuth apps to register (owner steps)

Since `plan/phase-seo-modules.md` S5 the core runs Google / Microsoft sign-in for every module (the
host OAuth service, `src/lib/server/oauth`): **one OAuth client per provider per company**, shared by
the modules that use it (Calendar sync K5/K6, Search Console, …). Each person later connects their
own account; the apps themselves are registered once per company.

Console host below: `os.cerberusblue.com`. Use your console host if it differs.

**Redirect URIs** to list at the provider (all of them on the one client):

| Path | Used by |
|---|---|
| `/api/oauth/google/callback`, `/api/oauth/microsoft/callback` | every module (the generic callback) |
| `/api/calendar/oauth/google/callback`, `/api/calendar/oauth/microsoft/callback` | Calendar (kept from K5/K6, so existing setups keep working) |

**Where the client goes.** An admin pastes each provider's client in **Settings → Sign-in apps**
(tool `settings.oauth_app_set`; `settings.oauth_apps_get` shows per provider whether it is set up, the
exact redirect URIs on this instance's origin and the scopes to allow; `settings.oauth_app_clear`
removes it). The client secret is sealed with a key derived from `TENANT_MASTER_KEY` and never shown
again. Setting and removing are human-only.

**Server alternative.** The host also reads these from the os workload's env at use time
(`ee secret set os <NAME>` declares and sets one; the workload gets it on its next deploy):

| Setting | Provider |
|---|---|
| `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` | Google |
| `MICROSOFT_OAUTH_CLIENT_ID`, `MICROSOFT_OAUTH_CLIENT_SECRET`, `MICROSOFT_OAUTH_TENANT` | Microsoft |

**Former names (before S5).** A box set up for Calendar has `GOOGLE_CALENDAR_CLIENT_ID/SECRET` and
`MICROSOFT_CALENDAR_CLIENT_ID/SECRET/TENANT`. They keep working, but only while **no** generic name of
that provider is set; the server logs a warning asking to rename them. To rename: set the generic
names to the same values, then remove the former ones. A generic name set next to a former one with a
different value is refused ("… differ"), never guessed; setting only some generic names switches that
provider to the generic names (the rest are reported missing).

**Both sources, no silent precedence:** only Settings → used; only the server env → used (boxes set
up before Settings → Sign-in apps keep working); both with equal values → fine; both with different
values → refused, "<Provider> sign-in is set on the server and in Settings with different values;
remove one" (clear it in Settings, or remove the env secret).

Until a provider is set up, Connect for it fails loud with "<Provider> sign-in is not set up yet: an
admin adds it in Settings → Sign-in apps.", and Calendar's settings show it (`calendar.connections_list`
→ `providers`, with the env names still unset in `missing`). Tokens are sealed with a key derived from `TENANT_MASTER_KEY` (already set on every install).

## Google (Google Calendar API)

1. https://console.cloud.google.com → project picker → **New project** (e.g. "eigenEnterprise"). Select it.
2. **APIs & Services → Library** → enable the APIs of the modules you use: "Google Calendar API" (Calendar sync), "Google Search Console API" (Search Console).
3. **APIs & Services → OAuth consent screen** (Google Auth Platform):
   - **Branding:** app name, support email, the console host as app domain, a privacy policy URL (required later for verification).
   - **Audience:** *Internal* if everyone uses your Google Workspace domain (no verification needed); otherwise *External*, and add each person under **Test users** until the app is verified.
   - **Data access → Add or remove scopes:** `openid` and `email` (the connected account's address is shown), plus each module's: `https://www.googleapis.com/auth/calendar.events` (Calendar; a "sensitive" scope: External apps need Google's verification before people outside the test list can connect), `https://www.googleapis.com/auth/webmasters.readonly` (Search Console).
4. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - Application type: **Web application**, name "eigenEnterprise".
   - **Authorized redirect URIs:** `https://os.cerberusblue.com/api/oauth/google/callback` and `https://os.cerberusblue.com/api/calendar/oauth/google/callback`
   - Create → copy **Client ID** and **Client secret**.
5. In eigenEnterprise: **Settings → Sign-in apps → Google** → paste the **Client ID** and **Client secret** → Save.
   (Server alternative, instead of Settings, never both with different values:
   `printf '%s' '<client id>' | ee secret set os GOOGLE_OAUTH_CLIENT_ID` and
   `printf '%s' '<client secret>' | ee secret set os GOOGLE_OAUTH_CLIENT_SECRET`.)

Note: this is a separate client from signing in to eigenEnterprise with Google (`GOOGLE_CLIENT_ID`), so that sign-in keeps its narrow scopes.

## Microsoft (Microsoft 365 / Outlook via Microsoft Graph)

1. https://entra.microsoft.com → **Identity → Applications → App registrations → New registration**.
   - Name "eigenEnterprise".
   - **Supported account types:** "Accounts in any organizational directory and personal Microsoft accounts" (works for work and outlook.com accounts). Only your company's tenant: "this organizational directory only".
   - **Redirect URI:** platform **Web**, `https://os.cerberusblue.com/api/oauth/microsoft/callback`; then under **Authentication** add `https://os.cerberusblue.com/api/calendar/oauth/microsoft/callback` too.
   - Register → copy **Application (client) ID** and **Directory (tenant) ID**.
2. **API permissions → Add a permission → Microsoft Graph → Delegated permissions:** `Calendars.ReadWrite`, `offline_access`, `User.Read` → Add. In a work tenant, **Grant admin consent** if your admin requires it.
3. **Certificates & secrets → Client secrets → New client secret** (24 months) → copy the **Value** right away (it's shown once). Put a reminder in your calendar to renew it before it expires.
4. In eigenEnterprise: **Settings → Sign-in apps → Microsoft** → paste the **Application (client) ID**,
   the secret **Value** and the tenant → Save. Tenant: `common` for "any directory + personal accounts";
   your tenant id for "this directory only".
   (Server alternative, instead of Settings, never both with different values: `ee secret set os` for
   `MICROSOFT_OAUTH_CLIENT_ID`, `MICROSOFT_OAUTH_CLIENT_SECRET` and `MICROSOFT_OAUTH_TENANT`, each as
   `printf '%s' '<value>' | ee secret set os <NAME>`.)

## Push notifications from the providers (v2, not built)

v1 polls: every connected calendar is synced every 3 minutes (and on "Sync now"). Google watch
channels and Graph subscriptions (`/api/calendar/push/google`, `/api/calendar/push/microsoft`) are
v2; nothing to register for them now.
