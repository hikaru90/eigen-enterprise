import { describe, expect, it } from 'vitest'
import { routeOwner } from '$lib/plugins/routes'
import { pluginGate } from '$lib/server/plugins/gate'

/** The makers' hubs' machine endpoints (official modules: contribute-hub, trace-hub, connect-hub, module-hub) sit under /api/hub, a core prefix. */
describe('/api/hub/* and the plugin gate', () => {
  it('is core to the plugin gate: a signed-out machine request passes it, whatever the plugins', async () => {
    expect(routeOwner('/api/hub/register')).toEqual({ owner: 'core' })
    expect(routeOwner('/api/hub/contributions/x')).toEqual({ owner: 'core' })
    const decision = await pluginGate(
      { pathname: '/api/hub/register', method: 'POST', isDataRequest: false, headers: new Headers(), userId: null },
      { activations: async () => new Map(), pluginName: async () => 'x', canManage: async () => false, log: () => {} },
    )
    expect(decision).toEqual({ kind: 'pass' })
  })
})
