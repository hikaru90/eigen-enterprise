import type { Pathname } from '$app/types'
import type { ShellRoutes } from '../../../contracts/sdk/official/shell'
import { PUBLISHED_SHELL } from '../../../contracts/sdk/official/published'

/**
 * Which plugin owns which route (owner, 2026-11-12: every sidebar entry is a
 * plugin; a switched-off one is switched off everywhere — its pages, its
 * APIs, its background work). The one map the plugin gate
 * ($lib/server/plugins/gate) reads and the sidebar takes its hrefs from, so
 * the dimmed entry and the gate cannot disagree. Pure (shared by server and
 * shell).
 *
 * Every route under src/routes/(nucleus) and src/routes/api is classified
 * here — owned by a plugin, or listed in CORE_ROUTES — and routes.spec.ts
 * fails for a route nobody classified, so a new plugin (or a new route of an
 * old one) cannot forget it. Matching is by path segment; the longest prefix
 * wins, so a core exception inside a plugin's prefix (dictation under
 * /api/capture) beats the plugin.
 */

/**
 * What a provider's webhook gets while its plugin is switched off:
 * - `drop`: accepted (200) and dropped with one log line — the provider must
 *   not retry, nothing is processed;
 * - `refuse`: the plugin_inactive JSON error (409) — the caller shows or keeps
 *   the failure (GitHub keeps a failed delivery to redeliver);
 * - `open`: keeps working while switched off (bookkeeping that keeps stored
 *   state true; never starts anything) — the route's own checks run unchanged.
 */
export type WebhookPolicy = 'drop' | 'refuse' | 'open'

export type WebhookRule = {
  /** Who calls it. */
  caller: string
  policy: WebhookPolicy
  /** Why this policy (shown in the spec, read by the next person). */
  why: string
}

export type PluginRoutes = {
  /** The sidebar entry's page (its href). */
  page: Pathname
  /** Further page prefixes of the plugin (besides `page` and `/m/<id>`). */
  pages?: string[]
  /** API prefixes the plugin owns. */
  api: string[]
  /** Provider webhooks inside the plugin's API prefixes and what they get while it is off. */
  webhooks?: Record<string, WebhookRule>
}

/** The generic module page of a plugin without a page of its own. */
export function moduleHref(id: string): Pathname {
  return `/m/${encodeURIComponent(id)}` as const
}

/** The core modules' plugins; every official module's plugin comes from its published shell contribution. */
export const CORE_PLUGIN_ROUTES: Record<string, PluginRoutes> = {
  email: {
    page: '/m/email',
    // /api/v1: the Owlery-compatible mail API (emails, campaigns, contact books, domains, analytics; API keys).
    api: ['/api/mail', '/api/v1'],
    webhooks: {
      '/api/mail/ses-events': {
        caller: 'Amazon SNS (SES delivery events)',
        policy: 'open',
        why: 'Bounces and complaints of mail sent before the switch-off keep the suppression list true (SNS-signature-checked as always); it sends nothing.',
      },
      '/api/mail/ses-inbound': {
        caller: 'Amazon SNS (SES receipt notifications)',
        policy: 'drop',
        why: 'No mail is taken in while Email is off; a refusal would only make SNS retry and give up. The raw mail stays in the company’s inbound S3 bucket.',
      },
      '/api/mail/unsubscribe': {
        caller: 'Recipients (the unsubscribe link in a sent mail)',
        policy: 'open',
        why: 'An unsubscribe must always work, also for mail sent before the switch-off.',
      },
      '/api/mail/assets': {
        caller: 'Mail clients (the images and fonts a sent marketing mail shows)',
        policy: 'open',
        why: 'Mail already sent keeps its images while Email is off; it only reads a public file and starts nothing.',
      },
    },
  },
  memory: {
    page: '/m/memory',
    api: [
      '/api/capture',
      '/api/tasks',
      '/api/thoughts',
      '/api/text-files',
      '/api/entities',
      '/api/graph',
      '/api/embeddings',
      '/api/timeline',
      '/api/temporal-events',
      '/api/memories',
      '/api/memory',
      '/api/retrieval',
    ],
  },
  // In the shell itself (no sidebar entry): the top bar, the panel and the
  // conversations. The agent engine (/api/agent), approvals, the activity log
  // (/assistant/activity) and speech stay core — see CORE_ROUTES.
  assistant: { page: '/assistant', api: ['/api/assistant', '/api/chat'] },
  // Booted only when switched on (no page or API of their own beyond /m/<id>).
  'chat-gateway': { page: moduleHref('chat-gateway'), api: [] },
}

/**
 * Every plugin's routes: the core's own, plus each official module's from its published shell
 * contribution (contracts/sdk/official/shell.ts). A plugin declared twice is a loud error.
 */
function pluginRoutes(): Record<string, PluginRoutes> {
  const out: Record<string, PluginRoutes> = { ...CORE_PLUGIN_ROUTES }
  for (const shell of PUBLISHED_SHELL) {
    const routes: ShellRoutes | null = shell.routes
    if (!routes) continue
    if (Object.hasOwn(out, shell.module)) throw new Error(`plugin routes: ${shell.module} is declared twice`)
    out[shell.module] = {
      page: routes.page as Pathname,
      ...(routes.pages ? { pages: [...routes.pages] } : {}),
      api: [...routes.api],
      ...(routes.webhooks ? { webhooks: { ...routes.webhooks } } : {}),
    }
  }
  return out
}

export const PLUGIN_ROUTES: Record<string, PluginRoutes> = pluginRoutes()

/**
 * Routes no plugin owns: the core (kernel, the agent engine, members,
 * settings, onboarding, auth). Settings → Modules is here, so a switched-off plugin can
 * always be switched back on. `/` matches only itself.
 */
export const CORE_ROUTES: readonly string[] = [
  // Pages (src/routes/(nucleus))
  '/',
  // The company activity log (every plugin's and agent's actions, and spend) inside the Assistant's area.
  '/assistant/activity',
  // A co-worker's browser, live: watch, take control to sign in, hand back (part of /coworkers).
  '/browser',
  '/contribute',
  '/coworkers',
  '/settings',
  // The kit gallery (owner 2026-12-22): every component in the variants the app uses.
  '/kit',
  // What changed in each release (kernel.whats_new over src/lib/changelog.ts): the core's, for everyone.
  '/whats-new',
  // The kit gallery: every component of the core's UI kit.
  '/kit',
  // The generic module page; each plugin's /m/<id> belongs to that plugin.
  '/m',
  // An official module's embed actions (plan/phase-module-releases.md §11): the embed host checks
  // the module itself (not loaded or switched off → 404), wherever the embed is placed.
  '/_embed',
  // Dev/e2e-only pages that place module embeds on a core page (they 404 outside dev).
  '/e2e-harness',
  // APIs (src/routes/api)
  '/api/activity',
  '/api/admin',
  '/api/agent',
  '/api/agents',
  '/api/approvals',
  // The picture and the input of a co-worker's live browser.
  '/api/browser',
  // Live cursors on every page (presence): the core's, whichever module's page they are on.
  '/api/presence',
  // Dictation in the assistant (and every mic) uses the capture transcription endpoints.
  '/api/capture/transcribe',
  '/api/capture/transcribe-chunk',
  '/api/claim',
  '/api/company',
  '/api/contribute',
  // A co-worker's profile (the /coworkers page is core).
  '/api/coworkers',
  // The dashboard at `/`, read again by the browser's dashboard cache.
  '/api/dashboard',
  // Prepaid AI credit: Settings › AI and the onboarding's credit act.
  '/api/ai-credit',
  // The company's domains (buy, connect): Settings › Domains and the onboarding's Domain act (plan/managed-domains.md).
  '/api/domains',
  // The company export download (plan/phase-export.md): the kernel's, owner only.
  '/api/exports',
  '/api/e2e',
  // The company import's upload (plan/phase-export.md X4): the kernel's, owner and admins.
  '/api/imports',
  // A managed box's ee asks os on loopback (seats, backup key), with the per-box bearer token;
  // they answer 404 themselves on a self-hosted install (no EE_FLEET_LOCAL_TOKEN).
  '/api/fleet',
  '/api/grounding',
  '/api/health',
  '/api/keys',
  '/api/log',
  '/api/mcp',
  // The top bar's bell: notifications.inbox / mark_read, part of the shell, not a plugin.
  '/api/notifications',
  // The host OAuth service's generic callback (plan/phase-seo-modules.md S5): it refuses a sign-in
  // whose module is switched off itself.
  '/api/oauth',
  '/api/onboarding',
  '/api/people',
  '/api/profile',
  '/api/push',
  '/api/scheduled-tasks',
  // The date field's plain-language box (dates.parse): part of the kit.
  '/api/dates',
  // Quick search, the ⌘K spotlight's results (search.quick, wish b932e322): part of the shell.
  '/api/search',
  '/api/session',
  // The sidebar's numbers and marks (shell.attention): part of the shell; the tool reads each
  // module only while it is on.
  '/api/shell',
  '/api/settings',
  '/api/tts',
  '/api/voice',
  '/api/webhooks',
]

/** What the switched-off page of a plugin shows (the plugin gate hands it on; the page guard throws it to (nucleus)/+error.svelte). */
export type PluginOff = {
  id: string
  name: string
  /** Owner or admin: may switch it on (Settings → Modules). */
  canManage: boolean
}

/** The switched-off page's heading (and its App.Error message). */
export function pluginOffMessage(name: string): string {
  return `${name} is switched off`
}

export type RouteOwner =
  | { owner: 'core' }
  | { owner: 'plugin'; plugin: string; surface: 'page' | 'api'; webhook?: WebhookRule }

/** Segment prefix match: `/drive` matches `/drive` and `/drive/x`, never `/drivers`. */
function under(prefix: string, pathname: string): boolean {
  if (prefix === '/') return pathname === '/'
  return pathname === prefix || pathname.startsWith(`${prefix}/`)
}

type Rule = { prefix: string; owner: RouteOwner }

function rules(): Rule[] {
  const out: Rule[] = CORE_ROUTES.map((prefix) => ({ prefix, owner: { owner: 'core' } }))
  for (const [plugin, routes] of Object.entries(PLUGIN_ROUTES)) {
    const pages = new Set([routes.page, moduleHref(plugin), ...(routes.pages ?? [])])
    for (const prefix of pages) out.push({ prefix, owner: { owner: 'plugin', plugin, surface: 'page' } })
    for (const prefix of routes.api) out.push({ prefix, owner: { owner: 'plugin', plugin, surface: 'api' } })
    for (const [prefix, webhook] of Object.entries(routes.webhooks ?? {})) {
      out.push({ prefix, owner: { owner: 'plugin', plugin, surface: 'api', webhook } })
    }
  }
  // Longest prefix first: the most specific rule wins.
  return out.sort((a, b) => b.prefix.length - a.prefix.length)
}

const RULES = rules()

/** Who owns a path: a plugin (page or API, maybe a webhook), the core, or nobody here (null: e.g. /login). */
export function routeOwner(pathname: string): RouteOwner | null {
  for (const rule of RULES) if (under(rule.prefix, pathname)) return rule.owner
  return null
}

/** Every prefix the map names (the spec checks each one matches a real route). */
export function allRoutePrefixes(): string[] {
  return RULES.map((r) => r.prefix)
}
