import { describe, expect, it } from 'vitest'
import { routeOwner } from '$lib/plugins/routes'

/**
 * The module hub's machine endpoints (/api/hub/modules/*) are the module-hub module's routes
 * (hikaru90/ee-mod-module-hub, pinned in modules.lock.json), served from its bundle; their behaviour
 * is specced in its repo. The core's part: they sit behind the core's plugin gate like the rest of /api/hub.
 */
describe('/api/hub/modules/*', () => {
  it('is core to the plugin gate, like the rest of /api/hub', () => {
    expect(routeOwner('/api/hub/modules/publish')).toEqual({ owner: 'core' })
  })
})
