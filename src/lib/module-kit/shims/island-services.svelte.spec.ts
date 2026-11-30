import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import {
  ISLAND_HOST_GLOBAL,
  type IslandBeforeNavigate,
  type IslandHostApi,
} from '../../../../contracts/official-module'
import { AppUpdate } from '../../app-update/state.svelte'
import { clientService, registerClientService } from '../../module-host/client-services'
import { keeperService } from '../../module-host/core-client-services'
import { createIslandNavigationHub } from '../../module-host/island-navigation'
import { PresenceFocus } from '../../presence/focus.svelte'
import * as islandAppUpdate from './bridges/app-update'
import Harness from './island-services-test-harness.svelte'
import { island, setIslandHost } from './island.svelte'
import { updated as islandUpdated } from './state'

/**
 * plan/phase-module-releases.md §13 in a real browser: an island component on the module-kit shims
 * reaches the core router's navigation lifecycle and a core client service (presence focus)
 * through the island host API, as an island build wires it.
 */
let hub: ReturnType<typeof createIslandNavigationHub>
let focus: PresenceFocus
let dropService: () => void
/** The core's page.state, as the host API reads it (Back/Forward restores another one). */
let coreState: Record<string, unknown>

beforeEach(() => {
  hub = createIslandNavigationHub({
    current: () => ({ url: new URL(window.location.href), params: null, route: { id: null } }),
  })
  focus = new PresenceFocus(() => {})
  dropService = registerClientService('presence.focus', keeperService(focus))
  coreState = {}
  const host = {
    ...hub.api,
    service: clientService,
    coreData: () => ({}),
    pageState: () => coreState,
  } as unknown as IslandHostApi
  ;(window as unknown as Record<string, unknown>)[ISLAND_HOST_GLOBAL] = host
  setIslandHost(undefined)
})

afterEach(() => {
  dropService()
  delete (window as unknown as Record<string, unknown>)[ISLAND_HOST_GLOBAL]
})

const leaving = (type = 'link'): IslandBeforeNavigate => ({
  from: null,
  to: { url: new URL('https://os.test/'), params: {}, route: { id: null } },
  type,
  willUnload: type === 'leave',
  complete: Promise.resolve(),
  cancel: vi.fn(),
})

describe('island shims: navigation lifecycle and client services (§13)', () => {
  it("follows the core's presence focus, and its own set reaches the core", async () => {
    render(Harness)
    await expect.element(page.getByTestId('focus')).toHaveTextContent('focus: none')
    focus.set({ kind: 'drive_file', id: 'core-file' })
    await expect.element(page.getByTestId('focus')).toHaveTextContent('focus: core-file')
    await page.getByRole('button', { name: 'Open' }).click()
    expect(focus.item).toEqual({ kind: 'drive_file', id: 'from-island' })
    await expect.element(page.getByTestId('focus')).toHaveTextContent('focus: from-island')
  })

  it('cancels a navigation (and leaving the page) while its box is ticked, never after', async () => {
    render(Harness)
    const free = leaving()
    hub.before(free)
    expect(free.cancel).not.toHaveBeenCalled()
    await page.getByLabelText('Unsaved').click()
    const blocked = leaving()
    hub.before(blocked)
    expect(blocked.cancel).toHaveBeenCalledTimes(1)
    const unload = leaving('leave')
    hub.before(unload)
    expect(unload.cancel).toHaveBeenCalledTimes(1)
  })

  it('gets afterNavigate on mount (enter) and after a core navigation', async () => {
    render(Harness)
    await expect.element(page.getByTestId('arrived')).toHaveTextContent('arrived: enter')
    await hub.after({ ...leaving(), type: 'popstate' }, async () => {})
    await expect.element(page.getByTestId('arrived')).toHaveTextContent('arrived: popstate')
  })

  it("re-reads the core's page.state on every update from the core (Back/Forward restoring a shallow entry)", async () => {
    const props = (n: number) => ({
      data: { n },
      layoutData: [],
      form: null,
      url: 'https://os.test/messages',
      params: {},
      status: 200,
    })
    island.props = props(1)
    coreState = { thread: 't1' }
    render(Harness)
    await expect.element(page.getByTestId('state')).toHaveTextContent('state: t1')
    // Back: the core router restored the earlier entry's state and the page host updated the
    // island (the generated entry's update(props) sets island.props).
    coreState = {}
    island.props = props(1)
    await expect.element(page.getByTestId('state')).toHaveTextContent('state: none')
    island.props = null
  })

  it('drops its registrations and its subscription when destroyed', async () => {
    const view = render(Harness)
    await page.getByLabelText('Unsaved').click()
    view.unmount()
    const nav = leaving()
    hub.before(nav)
    expect(nav.cancel).not.toHaveBeenCalled()
    // A core change after the island is gone reaches nobody (no error from a dead subscriber).
    focus.set({ kind: 'drive_file', id: 'later' })
    expect(focus.item?.id).toBe('later')
  })

  it('throws service_unavailable when the core has no such service', () => {
    dropService()
    expect(() => render(Harness)).toThrow(/service_unavailable/)
    dropService = () => {}
  })

  it("an island's stale-build state is the core's keeper (app.update), and updated reads through it", async () => {
    const core = new AppUpdate()
    const check = vi.spyOn(core, 'check').mockResolvedValue(true)
    const changed = vi.fn()
    core.changes.subscribe(changed)
    const drop = registerClientService('app.update', keeperService(core))
    try {
      islandAppUpdate.appUpdate.inline += 1
      expect(core.inline).toBe(1)
      expect(changed).toHaveBeenCalledTimes(1)
      core.detected = true
      expect(islandAppUpdate.appUpdate.detected).toBe(true)
      expect(await islandAppUpdate.checkUpdated()).toBe(true)
      expect(await islandUpdated.check()).toBe(true)
      expect(check).toHaveBeenCalledTimes(2)
      expect(islandUpdated.current).toBe(false)
    } finally {
      drop()
    }
    expect(() => islandAppUpdate.appUpdate.detected).toThrow(/service_unavailable/)
  })
})
