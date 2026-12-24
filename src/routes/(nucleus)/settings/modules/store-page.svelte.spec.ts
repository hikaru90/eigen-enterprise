import type { StoreDetail, StoreEntry, StoreListing } from '../../../../lib/core-modules/company-modules/store-types'
import type { OwnModule, StoreView } from './modules-data.server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page, userEvent } from 'vitest/browser'
import ModulesPage from './+page.svelte'

/** Each form action answers what the test set for it; what was sent is kept. */
const wire = vi.hoisted(() => ({
  answers: {} as Record<string, unknown>,
  sent: [] as Record<string, unknown>[],
  went: [] as string[],
  reloads: 0,
}))
type Submit = (input: unknown) => (r: { result: unknown; update: () => Promise<void> }) => Promise<void>
vi.mock('$app/forms', () => ({
  applyAction: async () => {},
  enhance: (form: HTMLFormElement, submit: Submit) => {
    const onsubmit = (e: SubmitEvent) => {
      e.preventDefault()
      const action = form.getAttribute('action')!.split('/').at(-1)!
      wire.sent.push({ action, ...Object.fromEntries(new FormData(form)) })
      void submit({ formElement: form })({ result: wire.answers[action], update: async () => void wire.reloads++ })
    }
    form.addEventListener('submit', onsubmit)
    return { destroy: () => form.removeEventListener('submit', onsubmit) }
  },
}))
vi.mock('$app/navigation', () => ({
  goto: async (href: string) => void wire.went.push(href),
  invalidateAll: async () => void wire.reloads++,
}))

const ok = (result: unknown = {}) => ({ type: 'success', data: { ok: true, result } })
const refused = (error: string) => ({ type: 'failure', data: { error, agent: { attempted: 'x', nextSteps: [] } } })

const entry = (id: string, name: string, over: Partial<StoreEntry> = {}): StoreEntry => ({
  id,
  name,
  description: `${name} for your company.`,
  publisher: 'Acme',
  version: '1.0.0',
  updatedAt: '2026-12-20T10:00:00.000Z',
  installs: 3,
  mine: false,
  installedVersion: null,
  action: 'install',
  ...over,
})
const TRACKER = entry('tracker', 'Parcel tracker', { description: 'Finds where a delivery is.' })
const WEATHER = entry('weather', 'Weather', { version: '2.0.0', installedVersion: '1.0.0', action: 'update' })
const NOTES = entry('notes', 'Shift notes', { installedVersion: '1.0.0', action: 'installed' })
const CLASH = entry('clash', 'Clash', { action: 'blocked' })

const submission = (id: string, over: Partial<StoreListing['submissions'][number]> = {}): StoreListing['submissions'][number] => ({
  module_id: id,
  name: id,
  version: '1.0.0',
  bundle_sha256: 'b'.repeat(64),
  publisher: 'Kindred',
  state: 'waiting',
  reason: null,
  submitted_at: '2026-12-24T10:00:00.000Z',
  decided_at: null,
  ...over,
})

const own = (id: string, name: string, over: Partial<OwnModule> = {}): OwnModule => ({
  id,
  kernelModuleId: `x-${id}`,
  name,
  version: '1.0.0',
  state: 'running',
  sentence: null,
  owner: 'u1',
  origin: 'own',
  commit: 'c'.repeat(40),
  pendingDeploy: null,
  network: [],
  secrets: [],
  reached: null,
  ...over,
})

const email = {
  id: 'email',
  name: 'Email',
  version: '0.1.0',
  description: 'Mail for the company.',
  origin: 'official',
  active: true,
  tools: [],
  requires: [],
  requiredBy: [],
  unavailable: false,
  release: { version: '3.1.0', back: null },
  events: null,
}
const SHARING = { by: 'u1', at: '2026-12-01T10:00:00.000Z' }

function data(over: Record<string, unknown> = {}) {
  return {
    view: 'installed',
    isOwner: true,
    own: { ok: true, modules: [] as OwnModule[], sharing: SHARING },
    store: null,
    plugins: [email],
    core: [{ id: 'kernel', name: 'Kernel', release: null }],
    removedData: [],
    ...over,
  }
}
const show = (over: Record<string, unknown> = {}, form: unknown = null) => render(ModulesPage, { data: data(over), form, params: {} } as never)
const storeOf = (modules: StoreEntry[], submissions: StoreListing['submissions'] = []): Promise<StoreView> =>
  Promise.resolve({ ok: true, modules, submissions })
const showStore = (modules: StoreEntry[], over: Record<string, unknown> = {}, submissions: StoreListing['submissions'] = []) =>
  show({ view: 'store', store: storeOf(modules, submissions), ...over })

beforeEach(() => {
  wire.answers = {}
  wire.sent = []
  wire.went = []
  wire.reloads = 0
})

describe('Settings → Modules › Store', () => {
  it('both views have their own address', async () => {
    showStore([])
    const tabs = page.getByTestId('modules-view')
    await expect.element(tabs.getByRole('link', { name: 'Installed' })).toHaveAttribute('href', '/settings/modules')
    await expect.element(tabs.getByRole('link', { name: 'Store' })).toHaveAttribute('href', '/settings/modules?view=store')
    await expect.element(tabs.getByRole('link', { name: 'Store' })).toHaveAttribute('aria-current', 'page')
  })

  it('lists store and official modules together, each with who made it, its version and what can be done', async () => {
    showStore([TRACKER, WEATHER, NOTES, CLASH])
    const tracker = page.getByTestId('store-module-x-tracker')
    await expect.element(tracker).toHaveTextContent('Finds where a delivery is.')
    await expect.element(tracker).toHaveTextContent('By Acme · Version 1.0.0')
    await expect.element(tracker.getByRole('button', { name: 'Install Parcel tracker' })).toBeInTheDocument()
    await expect.element(page.getByTestId('store-module-x-weather')).toHaveTextContent('Version 2.0.0, 1.0.0 is installed here')
    await expect.element(page.getByRole('button', { name: 'Update Weather' })).toBeInTheDocument()
    const notes = page.getByTestId('store-module-x-notes')
    await expect.element(notes.getByTestId('store-installed')).toHaveTextContent('Installed')
    await expect.element(notes.getByRole('button')).not.toBeInTheDocument()
    await expect.element(tracker.getByTestId('store-installed')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('store-module-email')).toHaveTextContent('By eigenEnterprise · Version 3.1.0')
    await expect.element(page.getByTestId('store-module-email').getByTestId('store-installed')).toBeInTheDocument()
    const clash = page.getByTestId('store-module-x-clash')
    await expect.element(clash).toHaveTextContent('another module on this server already uses the same short name (clash)')
    await expect.element(clash.getByRole('button')).not.toBeInTheDocument()
  })

  it('the search looks in names and descriptions; nothing found offers to clear it', async () => {
    showStore([TRACKER, WEATHER])
    const search = page.getByTestId('store-search')
    await search.fill('DELIVERY')
    await expect.element(page.getByTestId('store-module-x-tracker')).toBeInTheDocument()
    await expect.element(page.getByTestId('store-module-x-weather')).not.toBeInTheDocument()
    await search.fill('zebra')
    await expect.element(page.getByTestId('store-no-match')).toHaveTextContent('No module matches your search')
    await page.getByRole('button', { name: 'Clear search' }).click()
    await expect.element(page.getByTestId('store-module-email')).toBeInTheDocument()
  })

  it('an empty store says so and still lists the official modules', async () => {
    showStore([])
    await expect.element(page.getByTestId('store-empty')).toHaveTextContent('Yours can be the first')
    await expect.element(page.getByTestId('store-module-email')).toBeInTheDocument()
  })

  it('holds the place while the store answers; out of reach it says so, retries, and the rest still works', async () => {
    let answer: (v: StoreView) => void = () => {}
    const { rerender } = show({ view: 'store', store: new Promise<StoreView>((r) => (answer = r)) })
    await expect.element(page.getByTestId('store-loading')).toBeInTheDocument()
    // Nothing real stands below what the answer may put on top.
    await expect.element(page.getByTestId('store-search')).not.toBeInTheDocument()
    answer({ ok: false, error: 'The module hub cannot be reached.', agent: { attempted: 'x', nextSteps: [] } })
    const notice = page.getByTestId('store-unreachable')
    await expect.element(notice).toHaveTextContent('The store can\'t be opened right now')
    await expect.element(notice).toHaveTextContent('The module hub cannot be reached.')
    await expect.element(page.getByTestId('store-module-email')).toBeInTheDocument()
    await page.getByTestId('store-retry').click()
    expect(wire.reloads).toBe(1)
    await rerender({ data: data({ view: 'store', store: storeOf([TRACKER]) }) } as never)
    await expect.element(page.getByTestId('store-module-x-tracker')).toBeInTheDocument()
    await expect.element(notice).not.toBeInTheDocument()
  })
})

describe('installing from the store', () => {
  const detail = (e: StoreEntry, over: Partial<StoreDetail> = {}): StoreDetail => ({
    entry: e,
    grants: [
      { kind: 'tool', value: 'email.send_mail', added: true },
      { kind: 'event', value: 'email.mail_received', added: true },
      { kind: 'network', value: 'api.dhl.com:443', added: true },
      { kind: 'secret', value: 'DHL_KEY', added: true },
      { kind: 'background', value: '', added: true },
    ],
    provides: [{ name: 'find', summary: 'Finds a parcel by its number.' }],
    problem: null,
    ...over,
  })

  it('shows first what it may do, and only that click installs it; then it is under Installed', async () => {
    wire.answers = { storeDetail: ok(detail(TRACKER)), storeInstall: ok() }
    showStore([TRACKER])
    await page.getByRole('button', { name: 'Install Parcel tracker' }).click()
    const dialog = page.getByTestId('store-install-dialog')
    await expect.element(dialog).toHaveTextContent('Install Parcel tracker?')
    await expect.element(dialog.getByTestId('store-provides')).toHaveTextContent('Finds a parcel by its number.')
    const grants = dialog.getByTestId('store-grant')
    await expect.element(grants.nth(0)).toHaveTextContent('Use Email: send mail')
    await expect.element(grants.nth(1)).toHaveTextContent('Be told when something happens in Email: mail received')
    await expect.element(grants.nth(2)).toHaveTextContent('Reach api.dhl.com on the internet')
    await expect.element(grants.nth(3)).toHaveTextContent('Use a key you give it: DHL_KEY')
    await expect.element(grants.nth(4)).toHaveTextContent('Work in the background')
    await expect.element(dialog.getByText('New', { exact: true })).not.toBeInTheDocument()
    expect(wire.sent).toEqual([{ action: 'storeDetail', id: 'tracker' }])
    await dialog.getByTestId('store-install-confirm').click()
    await vi.waitFor(() => expect(wire.went).toEqual(['/settings/modules#plugin-x-tracker']))
    expect(wire.sent[1]).toEqual({ action: 'storeInstall', id: 'tracker', version: '1.0.0' })
  })

  it('an update marks what is new and lists it first', async () => {
    wire.answers = {
      storeDetail: ok(
        detail(WEATHER, {
          grants: [
            { kind: 'tool', value: 'email.send_mail', added: false },
            { kind: 'network', value: 'api.weather.com:8443', added: true },
            { kind: 'audience', value: 'forecast_today', added: true },
          ],
        }),
      ),
    }
    showStore([WEATHER])
    await page.getByRole('button', { name: 'Update Weather' }).click()
    const dialog = page.getByTestId('store-install-dialog')
    await expect.element(dialog).toHaveTextContent('Update Weather to 2.0.0?')
    const grants = dialog.getByTestId('store-grant')
    await expect.element(grants.nth(0)).toHaveTextContent('Reach api.weather.com:8443 on the internet New')
    await expect.element(grants.nth(1)).toHaveTextContent('Let more people use this part of it: forecast today New')
    await expect.element(grants.nth(2)).not.toHaveTextContent('New')
  })

  it('a module this server cannot run says why and has nothing to click', async () => {
    wire.answers = { storeDetail: ok(detail(TRACKER, { problem: 'It needs a newer eigenEnterprise.' })) }
    showStore([TRACKER])
    await page.getByRole('button', { name: 'Install Parcel tracker' }).click()
    await expect.element(page.getByTestId('store-install-problem')).toHaveTextContent('It needs a newer eigenEnterprise.')
    await expect.element(page.getByTestId('store-install-confirm')).not.toBeInTheDocument()
  })

  it('when its rights cannot be read there is nothing to install', async () => {
    wire.answers = { storeDetail: refused('The store did not answer.') }
    showStore([TRACKER])
    await page.getByRole('button', { name: 'Install Parcel tracker' }).click()
    await expect.element(page.getByTestId('store-install-dialog').getByRole('alert')).toHaveTextContent('The store did not answer.')
    await expect.element(page.getByTestId('store-install-confirm')).toBeDisabled()
  })

  it('a failed install says why and stays open', async () => {
    wire.answers = { storeDetail: ok(detail(TRACKER)), storeInstall: refused('Its tests failed here.') }
    showStore([TRACKER])
    await page.getByRole('button', { name: 'Install Parcel tracker' }).click()
    await page.getByTestId('store-install-confirm').click()
    await expect.element(page.getByTestId('store-install-dialog').getByRole('alert')).toHaveTextContent('Its tests failed here.')
    await expect.element(page.getByTestId('store-install-confirm')).toBeEnabled()
    expect(wire.went).toEqual([])
  })
})

describe('adding a module to the store', () => {
  const imported = { id: 'tracker', name: 'Parcel tracker', description: 'Finds where a delivery is.', version: '1.0.0', commit: 'c'.repeat(40) }

  it('a file, the publisher name, Send: the code is said to become public before that', async () => {
    wire.answers = { importFile: ok(imported), storeAdd: ok() }
    showStore([])
    await page.getByTestId('store-add').click()
    await userEvent.upload(page.getByTestId('add-module-file'), new File(['zip'], 'tracker.zip'))
    await expect.element(page.getByTestId('add-module-picked')).toHaveTextContent('Parcel tracker')
    await expect.element(page.getByTestId('add-module-public')).toHaveTextContent('Apache-2.0')
    const send = page.getByTestId('add-module-send')
    await expect.element(send).toBeDisabled()
    await page.getByTestId('add-module-publisher').fill('Kindred')
    await send.click()
    await expect.element(page.getByTestId('add-module-dialog')).not.toBeInTheDocument()
    expect(wire.sent.at(-1)).toEqual({ action: 'storeAdd', id: 'tracker', publisher: 'Kindred' })
  })

  it('a file that is no module, or too big, is refused here and never sent', async () => {
    showStore([])
    await page.getByTestId('store-add').click()
    await userEvent.upload(page.getByTestId('add-module-file'), new File([new Uint8Array(8 * 1024 * 1024 + 1)], 'big.zip'))
    await expect.element(page.getByTestId('add-module-error')).toHaveTextContent('up to 8 MB')
    const drop = page.getByTestId('add-module-drop').element()
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File(['x'], 'photo.png'))
    drop.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
    await expect.element(page.getByTestId('add-module-error')).toHaveTextContent('This is not a module file')
    expect(wire.sent).toEqual([])
  })

  it('a dropped file is checked on the server, and its refusal shown', async () => {
    wire.answers = { importFile: refused('module.yaml is missing.') }
    showStore([])
    await page.getByTestId('store-add').click()
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File(['x'], 'tracker.tar.gz'))
    page.getByTestId('add-module-drop').element().dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
    await expect.element(page.getByTestId('add-module-error')).toHaveTextContent('module.yaml is missing.')
    expect(wire.sent[0]).toMatchObject({ action: 'importFile', file: expect.any(File) })
  })

  it('a module built here can be chosen; one installed from the store cannot', async () => {
    showStore([NOTES], { own: { ok: true, sharing: SHARING, modules: [own('stock', 'Stock list'), own('notes', 'Shift notes', { origin: 'store' })] } })
    await page.getByTestId('store-add').click()
    await expect.element(page.getByTestId('add-module-pick-notes')).not.toBeInTheDocument()
    await page.getByTestId('add-module-pick-stock').click()
    await expect.element(page.getByTestId('add-module-picked')).toHaveTextContent('Stock list')
  })

  it('without the company’s OK nothing can be sent: the owner gives it here, an admin is told who can', async () => {
    const mods = [own('stock', 'Stock list')]
    wire.answers = { acceptSharing: ok() }
    const { rerender } = showStore([], { own: { ok: true, sharing: null, modules: mods } })
    await page.getByTestId('store-add').click()
    await page.getByTestId('add-module-pick-stock').click()
    await page.getByTestId('add-module-publisher').fill('Kindred')
    await expect.element(page.getByTestId('add-module-send')).toBeDisabled()
    await page.getByTestId('add-module-agree').click()
    expect(wire.sent).toEqual([{ action: 'acceptSharing' }])
    await rerender({ data: data({ view: 'store', store: storeOf([]), own: { ok: true, sharing: SHARING, modules: mods } }) } as never)
    await expect.element(page.getByTestId('add-module-agreed')).toBeInTheDocument()
    await expect.element(page.getByTestId('add-module-send')).toBeEnabled()
    await rerender({ data: data({ view: 'store', store: storeOf([]), isOwner: false, own: { ok: true, sharing: null, modules: mods } }) } as never)
    await expect.element(page.getByTestId('add-module-owner-agrees')).toHaveTextContent('The owner of your company')
    await expect.element(page.getByTestId('add-module-agree')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('add-module-send')).toBeDisabled()
  })

  it('shows where each added module stands, a declined one with the reason', async () => {
    showStore([entry('stock', 'Stock list', { mine: true, version: '1.0.0', action: 'installed' })], {}, [
      submission('stock', { version: '1.1.0' }),
      submission('stock', { state: 'approved' }),
      submission('tracker', { state: 'declined', reason: 'It sends names to a stranger.' }),
      submission('old', { state: 'approved' }),
    ])
    const stock = page.getByTestId('store-added-stock')
    await expect.element(stock).toHaveTextContent('Waiting for approval')
    await expect.element(stock).toHaveTextContent('Version 1.0.0 is still in the store.')
    await expect.element(page.getByTestId('store-added-tracker')).toHaveTextContent('Declined')
    await expect.element(page.getByTestId('store-added-tracker')).toHaveTextContent('It sends names to a stranger.')
    await expect.element(page.getByTestId('store-added-old')).toHaveTextContent('Taken out')
    await expect.element(page.getByTestId('store-withdraw-old')).not.toBeInTheDocument()
  })

  it('taking one out asks first and says that servers that have it keep it', async () => {
    wire.answers = { storeWithdraw: ok() }
    showStore([entry('stock', 'Stock list', { mine: true, action: 'installed' })], {}, [submission('stock', { state: 'approved' })])
    await page.getByTestId('store-withdraw-stock').click()
    await expect.element(page.getByTestId('store-withdraw-dialog')).toHaveTextContent('Servers that already have it keep it.')
    expect(wire.sent).toEqual([])
    await page.getByTestId('store-withdraw-confirm').click()
    expect(wire.sent).toEqual([{ action: 'storeWithdraw', id: 'stock' }])
  })
})

describe('Settings → Modules › Installed: the added modules', () => {
  const show1 = (over: Partial<OwnModule>, more: Record<string, unknown> = {}, form: unknown = null) =>
    show({ own: { ok: true, sharing: SHARING, modules: [own('stock', 'Stock list', over)] }, ...more }, form)

  it('says where a module stands and why, before the kernel knows it too', async () => {
    show1({ state: 'failed', sentence: 'Stock list is switched off because it stopped answering.' })
    const card = page.getByTestId('plugin-x-stock')
    await expect.element(card.getByTestId('company-module-state')).toHaveTextContent('Switched off')
    await expect.element(card.getByTestId('company-module-sentence')).toHaveTextContent('it stopped answering')
    await expect.element(card.getByTestId('plugin-version')).toHaveTextContent('1.0.0')
    await expect.element(card).toHaveTextContent('cccccccccccc')
    await expect.element(page.getByTestId('plugin-switch-x-stock')).not.toBeInTheDocument()
  })

  it('a first start says so, and is not listed as something the module may do', async () => {
    show1({ pendingDeploy: { commit: 'b'.repeat(40), by: 'agent', at: '2026-12-24T10:00:00.000Z', widens: ['a first deploy'] } })
    await expect.element(page.getByTestId('company-module-first-start')).toHaveTextContent('It has not run here before.')
    await expect.element(page.getByTestId('company-module-widens')).not.toBeInTheDocument()
  })

  it('a waiting version says what it may newly do and starts on the admin’s click', async () => {
    const commit = 'd'.repeat(40)
    show1({ pendingDeploy: { commit, by: 'agent', at: '2026-12-24T10:00:00.000Z', widens: ['permissions.network: api.dhl.com:443'] } })
    await expect.element(page.getByTestId('company-module-widens')).toHaveTextContent('reach api.dhl.com:443 on the internet')
    await page.getByTestId('company-module-deploy').click()
    expect(wire.sent).toEqual([{ action: 'deploy', id: 'stock', commit }])
  })

  it('shows what it reaches and what was refused', async () => {
    show1({
      network: ['api.dhl.com:443'],
      reached: { hosts: ['api.dhl.com:443'], refused: [{ at: '2026-12-24T10:00:00.000Z', host: 'evil.test', port: 443, reason: 'not approved' }] },
    })
    await expect.element(page.getByTestId('company-module-network')).toHaveTextContent('Reaches on the internet: api.dhl.com:443')
    await expect.element(page.getByTestId('company-module-refused')).toHaveTextContent('evil.test:443')
  })

  it('has a field for each key it needs', async () => {
    show1({ secrets: ['DHL_KEY'] })
    const field = page.getByLabelText('Key: DHL_KEY')
    await expect.element(field).toHaveAttribute('type', 'password')
    await field.fill('hunter2')
    await page.getByRole('button', { name: 'Save key' }).click()
    expect(wire.sent).toEqual([{ action: 'secretSet', id: 'stock', name: 'DHL_KEY', secret: 'hunter2' }])
  })

  it('removing asks first and says that code and data stay', async () => {
    show1({})
    await page.getByTestId('company-module-remove').click()
    await expect.element(page.getByRole('alertdialog')).toHaveTextContent('Its code and its data are kept.')
    expect(wire.sent).toEqual([])
    await page.getByTestId('company-module-remove-confirm').click()
    expect(wire.sent).toEqual([{ action: 'remove', id: 'stock' }])
  })

  it('a refusal shows on the module it belongs to', async () => {
    show1({}, {}, { action: 'deploy', moduleId: 'x-stock', error: 'It is not published.', agent: { attempted: 'x', nextSteps: [] } })
    await expect.element(page.getByTestId('plugin-x-stock').getByRole('alert')).toHaveTextContent('It is not published.')
  })

  it('an update found in the store goes through the same dialog as in the store', async () => {
    wire.answers = {
      checkVersions: { type: 'success', data: { newer: { 'x-stock': '1.1.0' }, failed: {}, storeFailed: null } },
      storeDetail: ok({ entry: entry('stock', 'Stock list', { version: '1.1.0', action: 'update' }), grants: [], provides: [], problem: null }),
    }
    show1({})
    await page.getByTestId('plugins-check').click()
    await page.getByTestId('plugin-update-x-stock').click()
    await expect.element(page.getByTestId('store-install-dialog')).toHaveTextContent('Update Stock list to 1.1.0?')
    expect(wire.sent.map((s) => s.action)).toEqual(['checkVersions', 'storeDetail'])
  })

  it('asks for the one-time sharing OK here too: the owner agrees, an admin reads who can', async () => {
    const modules = [own('stock', 'Stock list')]
    const { rerender } = show({ own: { ok: true, sharing: null, modules } })
    await page.getByTestId('company-modules-accept-sharing').click()
    expect(wire.sent).toEqual([{ action: 'acceptSharing' }])
    await rerender({ data: data({ isOwner: false, own: { ok: true, sharing: null, modules } }) } as never)
    await expect.element(page.getByTestId('company-modules-accept-sharing')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('company-modules-sharing')).toHaveTextContent('The owner gives this OK once')
  })

  it('a server that cannot run added modules says so quietly, and the official ones are there', async () => {
    show({ own: { ok: false, unsupported: true, error: 'Modules run only on a server ee manages.', agent: { attempted: 'x', nextSteps: [] } } })
    await expect.element(page.getByTestId('own-modules-unsupported')).toHaveTextContent('Modules run only on a server ee manages.')
    await expect.element(page.getByTestId('plugin-email')).toBeInTheDocument()
  })
})
