import type { TraceHub } from '$lib/traces/transport'

/**
 * The core's side of the traces phone-home (plan/traces-phone-home.md §3,
 * plan/phase-module-releases.md §10 step 5): the install's identity, registration and hub
 * transport are Contribute's (one signed identity per install, CONTRIBUTE_HUB_URL, no default),
 * and Contribute is core-wired, so the core composes them here. The traces module (loaded from its
 * bundle) sends through this and never imports Contribute.
 */
export async function contributeTraceHub(): Promise<TraceHub> {
  const { shareDeps } = await import('../../../../modules/contribute/share/live')
  const { ensureRegistered, installKey } = await import('../../../../modules/contribute/share/worker')
  const { signedRequest } = await import('../../../../modules/contribute/share/hub')
  const d = await shareDeps()
  return {
    config: () => {
      const c = d.hub()
      return c.ok ? { ok: true } : { ok: false, message: c.message }
    },
    async ready() {
      const settings = await d.share.settings()
      if (settings.revokedAt) return { ok: false, revoked: true, message: settings.lastError ?? 'The makers’ hub refused this install.' }
      const c = d.hub()
      if (!c.ok) return { ok: false, revoked: false, message: c.message }
      const key = await ensureRegistered(d, settings, d.transport(c.url))
      if (key) return { ok: true }
      const after = await d.share.settings()
      return { ok: false, revoked: after.revokedAt !== null, message: after.lastError ?? 'Registering this install with the makers’ hub failed.' }
    },
    async send(req) {
      const c = d.hub()
      if (!c.ok) throw new Error(c.message)
      const key = await installKey(d, await d.share.settings())
      return d.transport(c.url)(signedRequest(key, req.method, req.path, req.body, d.now()))
    },
    async unauthorized() {
      await d.share.setRegistered(null, d.now())
    },
  }
}

/** The makers' own install (the central Contribute board is on): it sends nothing. */
export async function isTracesHubInstall(): Promise<boolean> {
  const { isHubInstall } = await import('../../../../modules/contribute/share/live')
  return isHubInstall()
}
