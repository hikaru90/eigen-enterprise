import type { AppUser } from './app.d.ts'
import type { Handle, HandleServerError, ServerInit } from '@sveltejs/kit'
import { sequence } from '@sveltejs/kit/hooks'
import { svelteKitHandler } from 'better-auth/svelte-kit'
import { building, dev } from '$app/environment'
import { getTextDirection } from '$lib/paraglide/runtime'
import { paraglideMiddleware } from '$lib/paraglide/server'
import { releaseDurableHarnessLockForExit } from '$lib/server/agent/durable-harness'
import { hashApiKey } from '$lib/server/api-keys/api-key-utils'
import { isApiKeyRoute, parseBearerApiKey } from '$lib/server/api-keys/bearer-routes'
import { auth } from '$lib/server/auth'
import { startBackupHealthTicker } from '$lib/server/backups/live'
import { startCloudNoticeTicker } from '$lib/server/cloud-notices/live'
import { startWatchdogNoticeTicker } from '$lib/server/substrate/watchdog-notice-live'
import { injectAccountTheme } from '$lib/theme/theme'
import { bootApp } from '$lib/server/boot'
import { failOfficialModules, officialModulesReady } from '$lib/module-host/mount-table'
import { csrfRefusal, isForbiddenCrossSiteForm } from '$lib/server/csrf'
import { PoolExhaustedError, withRequestDb } from '$lib/server/db'
import { authSql } from '$lib/server/db/auth-db'
import { HEALTHZ_PATH, healthzResponse, poolExhaustedResponse } from '$lib/server/db/http'
import { tenantUserAsyncLocal } from '$lib/server/db/tenant-context'
import { E2E_HARNESS_SENTINEL, e2eHarness } from '$lib/server/e2e/harness-mode'
import { assertHarnessRunAllowed } from '$lib/server/e2e/harness-run-key'
import { domainsFromEnv } from '$lib/server/domains/env'
import { cloudFilesFromEnv } from '$lib/server/drive-files/cloud-files'
import { DRIVE_VIEW_PREFIX, driveViewUser } from '$lib/server/drive-view'
import { errorReport, genericSentence } from '$lib/server/errors/report'
import { activityRecorder, serverErrors } from '$lib/server/fleet/activity-live'
import { startJobQueueTicker } from '$lib/server/job-queue/ticker'
import { platformAiFromEnv } from '$lib/server/llm/platform-llm'
import { runWithRequestAiContext } from '$lib/server/llm/request-context'
import { startNotificationDispatchTicker } from '$lib/server/memory/notification-dispatch-ticker'
import { startSecurityTicker } from '$lib/server/security/live'
import { startLedgerTicker } from '$lib/server/ledger/live'
import { registerLiveUpgrade } from '$lib/server/live/socket'
import { startReleaseNoticeTicker, startUpgradeNotice } from '$lib/server/updates/live'
import { logOpsStartupDiagnostics } from '$lib/server/ops/startup-diagnostics'
import { pluginHandle } from '$lib/server/plugins/handle'
import { handleRouteRedirects } from '$lib/server/route-redirects'
import { livePluginGateDeps } from '$lib/server/plugins/live'
import { waitForModules } from '$lib/server/plugins/wait-for-modules'
import { installPromptShutdown } from '$lib/server/shutdown'
import { configuredMailTransport, configuredManagedMail } from './lib/core-modules/email/owlery/service'

if (!building) {
  // SIGTERM exits promptly; in-flight agent turns resume on reopen (D3).
  installPromptShutdown({ beforeExit: releaseDurableHarnessLockForExit })
  // Fail loud at boot on a bad MAIL_TRANSPORT (unknown value, or `fake` in
  // production without MAIL_TRANSPORT_FAKE_IN_PRODUCTION=1).
  if (configuredMailTransport() === 'fake') {
    console.warn(
      '[mail] MAIL_TRANSPORT=fake: no email leaves this server; mails are captured in mail_fake_sent',
    )
  }
  // eigenEnterprise Mail: all ten EE_MAIL_* or none; a partial set throws here.
  configuredManagedMail()
  // The platform AI from hosting: all four PLATFORM_LLM_* or none; a partial set throws here.
  platformAiFromEnv()
  // Managed domains: both EE_DOMAINS_* or none; a partial set throws here (plan/managed-domains.md).
  domainsFromEnv()
  // Company files with the hosting: EE_FILE_STORAGE is "cloud" or absent; "cloud" without EE_DOMAINS_* throws here.
  cloudFilesFromEnv(process.env)
  logOpsStartupDiagnostics()
  // The live channel of open tabs (one web socket each): the process entry hands its upgrades over.
  registerLiveUpgrade()
  startJobQueueTicker()
  startNotificationDispatchTicker()
  // Backups (plan/phase-backups.md): mirror ee's runs into kernel_events, alert the owner on a failed/missing night.
  startBackupHealthTicker()
  // A new platform release: one push to the owner and admins, linking Settings → Updates (wish 9641ea7f); hosted: the planned update.
  startReleaseNoticeTicker()
  // This release just replaced an older one: a push to the owner and admins, a bell item with what changed for everyone (owner 2026-12-17).
  startUpgradeNotice()
  // ee's watchdog restarted a hung slot: one push to the owner and a bell item (incident 2026-12-03, step 10).
  startWatchdogNoticeTicker()
  // The read-only security checks of this install, once a day (Settings → Security).
  startSecurityTicker()
  // The business ledger: witnessed by Cloud nightly, its chains recomputed weekly (plan/phase-business-ledger.md §4.1).
  startLedgerTicker()
  // The operator's own server: eigenEnterprise Cloud's notices about the fleet, pulled every minute (Contract C).
  startCloudNoticeTicker()
  // Composition root: kernel → orchestrator → chat gateway. bootApp memoizes,
  // so repeated hook loads boot once per process; a failed boot logs and fails
  // loud (unhandled rejection) — the memo is cleared so the next call retries.
  bootApp().catch((err) => {
    console.error('[boot]', err)
    // Requests waiting for the official modules fail loud instead of hanging.
    failOfficialModules(err)
    throw err
  })
}

/**
 * SvelteKit's cross-site form check, run here (svelte.config.js disables the
 * built-in one) so Amazon SNS can post to /api/mail/ses-events and
 * /api/mail/ses-inbound — see $lib/server/csrf. Like SvelteKit's, it is off in dev mode.
 */
const handleCsrf: Handle = ({ event, resolve }) => {
  if (!dev && isForbiddenCrossSiteForm(event.request, event.url)) return csrfRefusal(event.request)
  return resolve(event)
}

const handleParaglide: Handle = ({ event, resolve }) =>
  paraglideMiddleware(event.request, ({ request, locale }) => {
    event.request = request

    return resolve(event, {
      // The account's theme (set by the root layout load) rides the <html>
      // tag so the pre-paint script never flashes the wrong theme (wish b8ee8878).
      transformPageChunk: ({ html }) =>
        injectAccountTheme(
          html
            .replace('%paraglide.lang%', locale)
            .replace('%paraglide.dir%', getTextDirection(locale)),
          event.locals.appearance,
        ),
    })
  })

/**
 * Serve OAuth 2.0 discovery documents required by MCP clients.
 * We don't run a real OAuth server — we advertise Bearer-token-only auth
 * so clients that already have an API key skip the OAuth dance entirely.
 */
const handleWellKnown: Handle = async ({ event, resolve }) => {
  const { pathname } = new URL(event.request.url)
  const origin = new URL(event.request.url).origin

  // Both path-specific (/api/mcp) and root variants are handled
  if (
    pathname === '/.well-known/oauth-protected-resource' ||
    pathname === '/.well-known/oauth-protected-resource/api/mcp'
  ) {
    return new Response(
      JSON.stringify({
        resource: `${origin}/api/mcp`,
        authorization_servers: [origin],
        bearer_methods_supported: ['header'],
        resource_name: 'Eigen Memory MCP',
      }),
      { headers: { 'content-type': 'application/json' } },
    )
  }

  if (pathname === '/.well-known/oauth-authorization-server') {
    return new Response(
      JSON.stringify({
        issuer: origin,
        authorization_endpoint: `${origin}/login`,
        token_endpoint: `${origin}/api/auth/token`,
        response_types_supported: ['token'],
        grant_types_supported: ['urn:ietf:params:oauth:grant-type:api-key'],
        token_endpoint_auth_methods_supported: ['none'],
      }),
      { headers: { 'content-type': 'application/json' } },
    )
  }

  return resolve(event)
}

const handleBetterAuth: Handle = async ({ event, resolve }) => {
  const session = await auth.api.getSession({ headers: event.request.headers })

  if (session) {
    event.locals.session = session.session
    event.locals.user = session.user
    // A signed-in request: the member's activity day for the fleet's usage counts (one write a day, then at most hourly).
    if (!building) void activityRecorder.seen(session.user.id)
  }

  // API key auth. A key authenticates only on the routes built for keys
  // (API_KEY_ROUTES); everywhere else the header is ignored and the request
  // stays anonymous. Decided here rather than per route because
  // resolveWithAppDb activates the tenant DB session from locals.user before
  // any route runs.
  if (!event.locals.user && isApiKeyRoute(event.url.pathname)) {
    const rawKey = parseBearerApiKey(event.request.headers.get('authorization'))
    if (rawKey) {
      const hash = hashApiKey(rawKey)
      const rows = await authSql<Array<{ id: string; user_id: string; key_name: string }>>`
				SELECT id, user_id, key_name FROM public.resolve_user_api_key(${hash})
			`
      if (rows.length > 0) {
        const row = rows[0]
        authSql`SELECT touch_user_api_key(${row.id}::uuid)`.catch(() => {
          /* non-critical */
        })
        event.locals.apiKeyAuth = { id: row.id, name: row.key_name }
        event.locals.user = {
          id: row.user_id,
          email: '',
          name: '',
          emailVerified: false,
          createdAt: new Date(),
          updatedAt: new Date(),
          image: null,
        } satisfies AppUser
      }
    }
  }

  // A rendered Drive HTML page runs in a sandboxed frame (opaque origin), so
  // its requests for its own files may come without the session cookie. The
  // view token in the path signs it in as the person who opened it, on that
  // route only (src/routes/api/drive/view).
  if (!event.locals.user && event.url.pathname.startsWith(DRIVE_VIEW_PREFIX)) {
    const userId = driveViewUser(event.url.pathname)
    if (userId) {
      event.locals.user = {
        id: userId,
        email: '',
        name: '',
        emailVerified: false,
        createdAt: new Date(),
        updatedAt: new Date(),
        image: null,
      } satisfies AppUser
    }
  }

  const clientIp = (() => {
    try {
      return event.getClientAddress()
    } catch {
      return null
    }
  })()

  const resolveWithAppDb: typeof resolve = async (opts) => {
    if (building) {
      return resolve(opts)
    }

    // The request's connection is reserved on its first query, not here (incident 2026-12-03):
    // a route that reads its upload body first holds no connection while the body arrives.
    const uid = event.locals.user?.id ?? ''
    try {
      return await withRequestDb(uid, () => {
        const run = () => runWithRequestAiContext(clientIp, () => resolve(opts))
        return uid ? tenantUserAsyncLocal.run(uid, run) : run()
      })
    } catch (err) {
      if (err instanceof PoolExhaustedError) return poolExhaustedResponse(event)
      throw err
    }
  }

  return svelteKitHandler({ event, resolve: resolveWithAppDb, auth, building })
}

/** COOP only — do not set COEP `require-corp` globally; it blocks third-party scripts (e.g. PayPal SDK). */
const handleCrossOriginOpenerPolicy: Handle = async ({ event, resolve }) => {
  const response = await resolve(event)
  response.headers.set('Cross-Origin-Opener-Policy', 'same-origin-allow-popups')
  return response
}

const handlePostHogProxy: Handle = async ({ event, resolve }) => {
  const { pathname } = event.url

  if (pathname.startsWith('/ingest')) {
    const useAssetHost =
      pathname.startsWith('/ingest/static/') || pathname.startsWith('/ingest/array/')
    const hostname = useAssetHost ? 'eu-assets.i.posthog.com' : 'eu.i.posthog.com'

    const url = new URL(event.request.url)
    url.protocol = 'https:'
    url.hostname = hostname
    url.port = '443'
    url.pathname = pathname.replace(/^\/ingest/, '')

    const headers = new Headers(event.request.headers)
    headers.set('host', hostname)
    headers.set('accept-encoding', '')

    const clientIp = event.request.headers.get('x-forwarded-for') || event.getClientAddress()
    if (clientIp) {
      headers.set('x-forwarded-for', clientIp)
    }

    const response = await fetch(url.toString(), {
      method: event.request.method,
      headers,
      body: event.request.body,
      // @ts-expect-error - duplex is required for streaming request bodies
      duplex: 'half',
    })

    return response
  }

  return resolve(event)
}

/** Server start. */
export const init: ServerInit = () => {
  assertHarnessRunAllowed(e2eHarness && !dev, process.env, E2E_HARNESS_SENTINEL)
  // Shared Memory (drizzle/0164): re-seal rows whose key does not match their visibility
  // (the migration's backfill; a safety net after). Logs per person, loud on failure.
  void import('$lib/server/memory/shared-memory-keys')
    .then(({ reconcileSharedMemoryKeysAtStartup }) => reconcileSharedMemoryKeysAtStartup())
    .catch((err: unknown) => console.error('[shared-memory-keys] startup re-key failed', err))
  // Drive files are sealed at rest (wish e840c02c): Drive (an official module) seals the blobs
  // written before that from its start() (modules/drive/official.ts).
  // Memory's documents are Drive files (drizzle/0191): copy the text files not copied yet, once the
  // official modules are loaded (Drive is reached through its port drive.files).
  void officialModulesReady()
    .then(() => import('$lib/server/text-files/drive-backfill'))
    .then(({ copyTextFilesToDriveAtStartup }) => copyTextFilesToDriveAtStartup())
    .catch((err: unknown) => console.error('[memory-documents] startup copy into Drive failed', err))
  // Company export (plan/phase-export.md X1): a build this restart cut off is failed, said plainly.
  void import('$lib/server/export/company/live')
    .then(async ({ failInterruptedExports }) => {
      const n = await failInterruptedExports()
      if (n) console.error(`[company-export] ${n} export(s) were cut off by the restart and are marked failed`)
    })
    .catch((err: unknown) => console.error('[company-export] startup check failed', err))
  // Company import (X4): an import this restart cut off is failed, said plainly (its rows stay; the report says how far it got).
  void import('$lib/server/import/company/live')
    .then(async ({ failInterruptedImports }) => {
      const n = await failInterruptedImports()
      if (n) console.error(`[company-import] ${n} import(s) were cut off by the restart and are marked failed`)
    })
    .catch((err: unknown) => console.error('[company-import] startup check failed', err))
}

/**
 * The plugin gate (owner, 2026-11-12: every sidebar entry is a plugin): a
 * switched-off plugin's APIs answer 409 plugin_inactive, its provider
 * webhooks get their decided policy, its pages the switched-off page — see
 * $lib/server/plugins/gate. Runs after sign-in is known (handleBetterAuth),
 * inside the request's DB session; the activation set is cached in-process.
 */
const handlePlugins: Handle = building
  ? ({ event, resolve }) => resolve(event)
  : pluginHandle(livePluginGateDeps)

/**
 * GET /healthz (incident 2026-12-03, P0 step 8): answered first, before sign-in, locale and the
 * plugin gate, so it needs no session, renders no layout and touches no other pool. 200 { ok:
 * true } when a request-pool connection is reserved and answers `select 1` within 2 s; else 503
 * { ok: false, reason }. (`/api/health`, ee's release gate, also waits for the official modules.)
 */
/**
 * The server's own errors (an HTTP 5xx answer, or a throw that becomes one) per UTC day, for the fleet's usage
 * counts (src/lib/server/fleet/activity.ts): counted in memory, written together every few seconds.
 */
const handleServerErrorCount: Handle = async ({ event, resolve }) => {
  let response: Response
  try {
    response = await resolve(event)
  } catch (err) {
    if (!building) serverErrors.record()
    throw err
  }
  if (!building && response.status >= 500) serverErrors.record()
  return response
}

const handleHealthz: Handle = ({ event, resolve }) => {
  if (!building && event.url.pathname === HEALTHZ_PATH && event.request.method === 'GET')
    return healthzResponse()
  return resolve(event)
}

export const handle: Handle = sequence(
  handleHealthz,
  handleServerErrorCount,
  handleCsrf,
  handlePostHogProxy,
  handleParaglide,
  handleWellKnown,
  handleBetterAuth,
  handleCrossOriginOpenerPolicy,
  waitForModules,
  handlePlugins,
  // Last, so sign-in and the plugin gate decide first, exactly as when these were page loads.
  handleRouteRedirects,
)

/**
 * What the server log gets for one unexpected error: the stack (and its cause
 * chain), never the thrown value's own fields — those can carry anything.
 */
function describeServerError(error: unknown): string {
  const parts: string[] = []
  let current: unknown = error
  for (let depth = 0; current !== undefined && current !== null && depth < 5; depth++) {
    if (!(current instanceof Error)) {
      parts.push(`non-Error value (${typeof current})`)
      break
    }
    parts.push(current.stack ?? `${current.name}: ${current.message}`)
    current = current.cause
  }
  return parts.join('\nCaused by: ')
}

/**
 * Unexpected errors (the "Internal Error" page) go to the server log — the
 * journal on the box — and to PostHog when it is configured. The log names
 * the method, path (never the query string), route and status; request
 * headers, cookies and bodies are never logged.
 */
export const handleError: HandleServerError = ({ error, status, event, message }) => {
  if (status !== 404) {
    console.error(
      `[server error] ${status} ${event.request.method} ${event.url.pathname} (route ${event.route?.id ?? 'none'})\n${describeServerError(error)}`,
    )
  }
  // The one error shape: the page shows the plain sentence and offers "Copy agent
  // instructions". The cause chain is only handed to a signed-in member of the
  // company; a visitor's copy names the route, method and status only.
  const route = event.route?.id ?? 'none'
  const report = errorReport(error, {
    attempted: `${event.request.method} ${event.url.pathname} (route ${route})`,
    nextSteps: [
      `An unexpected error escaped the route handler for ${route}: find the \`[server error] ${status}\` line for this path in the server journal at the time above; it carries the stack.`,
      'Turn the cause into a handled failure: catch it where it is raised and return an ErrorReport (src/lib/server/errors/report.ts) with a plain sentence.',
    ],
  })
  const agent = event.locals.user
    ? report.agent
    : { attempted: report.agent.attempted, nextSteps: report.agent.nextSteps }
  return { message: status === 404 ? message : genericSentence(), agent }
}
