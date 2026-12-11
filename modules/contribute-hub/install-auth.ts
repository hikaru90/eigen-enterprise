import type { HubDeps, HubRequest } from './service'
import type { HubInstallAuth, HubInstallDirectory } from './published/wire'
import { HUB_ERROR_STATUS, HubError } from './errors'
import { authenticate } from './service'

/**
 * Port contribute-hub.install-auth (published/wire.ts): the board's check of an install's signed
 * request for the other makers' hubs (trace-hub, connect-hub, the module hub) — the same
 * `authenticate` as the board's own endpoints. A refusal (HubError) is answered as is; any other
 * failure (the database) is thrown.
 */
export function installAuth(deps: () => Promise<HubDeps>): HubInstallAuth {
  return {
    authenticate: async (req: HubRequest) => {
      try {
        return { ok: true, installId: (await authenticate(await deps(), req)).installId }
      } catch (err) {
        if (err instanceof HubError) return { ok: false, status: HUB_ERROR_STATUS[err.code], code: err.code, message: err.message }
        throw err
      }
    },
  }
}

/** Port contribute-hub.installs (published/wire.ts): the registered installs that are not revoked. */
export function installDirectory(deps: () => Promise<HubDeps>): HubInstallDirectory {
  return { activeInstallIds: async () => (await deps()).store.activeInstallIds() }
}
