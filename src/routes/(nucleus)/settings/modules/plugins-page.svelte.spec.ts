import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import PluginsPage from './+page.svelte'

/** A submit runs the page's own enhance callback with this result, as SvelteKit does after the action answered. */
const answer = vi.hoisted(() => ({ result: null as unknown, sent: [] as Record<string, string>[] }))
vi.mock('$app/forms', () => ({
  applyAction: async () => {},
  enhance: (form: HTMLFormElement, submit: (input: unknown) => (r: { result: unknown; update: () => Promise<void> }) => Promise<void>) => {
    const onsubmit = (e: SubmitEvent) => {
      e.preventDefault()
      answer.sent.push({ action: form.getAttribute('action')!, ...(Object.fromEntries(new FormData(form)) as Record<string, string>) })
      void submit({ formElement: form })({ result: answer.result, update: async () => {} })
    }
    form.addEventListener('submit', onsubmit)
    return { destroy: () => form.removeEventListener('submit', onsubmit) }
  },
}))

type Ref = { id: string; name: string; active: boolean }
const row = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id,
  name,
  version: '0.1.0',
  description: `${name} for the company.`,
  origin: 'official',
  active: true,
  tools: [`${id}.list`, `${id}.send`],
  requires: [] as Ref[],
  requiredBy: [] as Ref[],
  unavailable: false,
  release: null as { version: string; back: string | null } | null,
  events: null,
  ...over,
})

const PLUGINS = [
  row('messages', 'Messages', { requiredBy: [{ id: 'calls', name: 'Calls', active: true }] }),
  row('calls', 'Calls', { requires: [{ id: 'messages', name: 'Messages', active: true }] }),
  row('drive', 'Drive', { active: false, tools: [] }),
]
const CORE = [
  { id: 'kernel', name: 'Kernel', release: null },
  { id: 'members', name: 'Members', release: null },
]

const INSTALLED = { view: 'installed', isOwner: true, own: { ok: true, modules: [], sharing: null }, store: null }
const props = (form: unknown = null, plugins = PLUGINS) => ({ data: { ...INSTALLED, plugins, core: CORE, removedData: [] }, form, params: {} }) as never

describe('Settings → Modules page', () => {
  it('lists every plugin as official, on or off, with what it needs and what needs it', async () => {
    render(PluginsPage, props())
    const messages = page.getByTestId('plugin-messages')
    await expect.element(messages).toHaveTextContent('Messages')
    await expect.element(messages.getByTestId('plugin-origin')).toHaveTextContent('Official')
    await expect.element(messages.getByTestId('plugin-state')).toHaveTextContent('On')
    await expect.element(messages).toHaveTextContent('Needed by Calls')
    await expect.element(page.getByTestId('plugin-calls')).toHaveTextContent('Needs Messages')
    await expect.element(page.getByTestId('plugin-drive').getByTestId('plugin-state')).toHaveTextContent('Off')
    await expect.element(page.getByTestId('plugin-switch-messages')).toHaveAttribute('aria-checked', 'true')
    await expect.element(page.getByTestId('plugin-switch-drive')).toHaveAttribute('aria-checked', 'false')
  })

  it('a plugin this server cannot run says so and has no working switch (wish ab07738a)', async () => {
    const recap = row('recap', 'Recap', {
      active: false,
      unavailable: true,
      requires: [{ id: 'chat-gateway', name: 'chat-gateway', active: false }],
    })
    render(PluginsPage, props(null, [...PLUGINS, recap]))
    await expect
      .element(page.getByTestId('plugin-unavailable-recap'))
      .toHaveTextContent('Not available on this server')
    await expect.element(page.getByTestId('plugin-recap')).not.toHaveTextContent('Needs chat-gateway')
    await expect.element(page.getByTestId('plugin-switch-recap')).toBeDisabled()
  })

  it('a plugin that listens to events shows how far behind it is, and a failing delivery in its words', async () => {
    const contacts = row('contacts', 'Contacts', {
      events: { types: 2, waiting: 4, waitingCapped: false, failing: { attempts: 3, error: 'table locked' }, dropped: 1 },
    })
    const capped = row('crm', 'CRM', { events: { types: 5, waiting: 1000, waitingCapped: true, failing: null, dropped: 0 } })
    render(PluginsPage, props(null, [...PLUGINS, contacts, capped]))
    await expect.element(page.getByTestId('plugin-events-contacts')).toHaveTextContent('Listens to 2 event types · 4 waiting · 1 given up after 24 h')
    await expect.element(page.getByTestId('plugin-events-failing-contacts')).toHaveTextContent('Event delivery fails (3 tries so far): table locked')
    await expect.element(page.getByTestId('plugin-events-crm')).toHaveTextContent('Listens to 5 event types · 1000+ waiting')
    await expect.element(page.getByTestId('plugin-events-failing-crm')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('plugin-events-messages')).not.toBeInTheDocument()
  })

  it('shows the core as one line that cannot be switched off, and no company group while there is none', async () => {
    render(PluginsPage, props())
    await expect.element(page.getByTestId('plugins-core')).toHaveTextContent('Kernel, Members')
    await expect.element(page.getByTestId('plugins-core')).toHaveTextContent('cannot be switched off')
    await expect.element(page.getByTestId('plugins-company')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('plugin-switch-kernel')).not.toBeInTheDocument()
  })

  it('switching off asks first: what goes, that the data is kept — and cancel leaves it on', async () => {
    render(PluginsPage, props())
    await page.getByTestId('plugin-switch-calls').click()
    const confirm = page.getByTestId('plugin-confirm-calls')
    await expect.element(confirm).toHaveTextContent('Switch off Calls?')
    await expect.element(confirm).toHaveTextContent('sidebar')
    await expect.element(confirm).toHaveTextContent('The agent can no longer use its 2 tools')
    await expect.element(confirm).toHaveTextContent('Everything it has stored is kept')
    await expect.element(confirm.getByRole('button', { name: 'Switch off' })).toHaveAttribute('type', 'submit')
    await expect
      .element(page.getByTestId('plugin-confirm-form-calls'))
      .toHaveAttribute('action', '?/deactivate')
    await expect.element(page.getByTestId('plugin-switch-calls')).toHaveAttribute('aria-checked', 'true')
    await confirm.getByRole('button', { name: 'Cancel' }).click()
    await expect.element(confirm).not.toBeInTheDocument()
    await expect.element(page.getByTestId('plugin-switch-calls')).toHaveAttribute('aria-checked', 'true')
  })

  it('says up front which plugins need the one being switched off', async () => {
    render(PluginsPage, props())
    await page.getByTestId('plugin-switch-messages').click()
    await expect.element(page.getByTestId('plugin-confirm-messages')).toHaveTextContent('Calls needs it')
  })

  it('switching on is a direct switch: the activate form for that plugin', async () => {
    render(PluginsPage, props())
    await expect.element(page.getByTestId('plugin-activate-form-drive')).toHaveAttribute('action', '?/activate')
    await expect.element(page.getByTestId('plugin-confirm-drive')).not.toBeInTheDocument()
  })

  it('shows the kernel’s refusal as it is, on the plugin it belongs to', async () => {
    render(
      PluginsPage,
      props({ action: 'deactivate', moduleId: 'messages', error: 'Calls needs Messages: switch off Calls first.' }),
    )
    await expect
      .element(page.getByTestId('plugin-messages').getByRole('alert'))
      .toHaveTextContent('Calls needs Messages: switch off Calls first.')
    await expect.element(page.getByTestId('plugin-calls').getByRole('alert')).not.toBeInTheDocument()
  })

  it('lists company plugins in their own group once there are any', async () => {
    render(PluginsPage, props(null, [...PLUGINS, row('crm', 'CRM', { origin: 'company' })]))
    await expect.element(page.getByTestId('plugins-company').getByTestId('plugin-crm')).toBeInTheDocument()
    await expect.element(page.getByTestId('plugin-crm').getByTestId('plugin-origin')).toHaveTextContent('Added')
  })

  it('offers neither to make a module nor to manage own ones elsewhere (owner 2026-12-24)', async () => {
    render(PluginsPage, props(null, [...PLUGINS, row('assistant', 'Your company brain')]))
    await expect.element(page.getByTestId('plugin-assistant')).toBeInTheDocument()
    await expect.element(page.getByRole('link', { name: 'Manage your own modules' })).not.toBeInTheDocument()
    await expect.element(page.getByRole('link', { name: 'Make a module' })).not.toBeInTheDocument()
    await expect.element(page.getByTestId('own-modules')).not.toBeInTheDocument()
  })

  it('shows the version that runs and the one to go back to; nothing to install until a check found it', async () => {
    render(PluginsPage, props(null, [...PLUGINS, row('support', 'Support', { release: { version: '0.6.2', back: '0.6.1' } })]))
    const support = page.getByTestId('plugin-support')
    await expect.element(support.getByTestId('plugin-version')).toHaveTextContent('0.6.2')
    await expect.element(support.getByRole('button', { name: 'Go back to 0.6.1' })).toHaveAttribute('type', 'submit')
    await expect.element(page.getByTestId('plugin-update-support')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('plugins-check')).toHaveTextContent('Check for new versions')
  })

  it('a version that could not be installed says why on its module', async () => {
    render(
      PluginsPage,
      props({ action: 'install', moduleId: 'messages', error: 'messages 2.0.0 needs a newer eigenEnterprise.' }),
    )
    await expect.element(page.getByTestId('plugin-messages').getByRole('alert')).toHaveTextContent('needs a newer eigenEnterprise')
  })

  const CORE_TRACES = [...CORE, { id: 'traces', name: 'Traces', release: { version: '2.0.0', back: null } }]
  const versioned = () =>
    ({
      data: {
        ...INSTALLED,
        plugins: [
          row('support', 'Support', { release: { version: '0.6.1', back: null } }),
          row('brand', 'Brand', { release: { version: '1.8.0', back: null } }),
        ],
        core: CORE_TRACES,
        removedData: [],
      },
      form: null,
      params: {},
    }) as never

  it('a check offers the newer version on its module, always-on ones included, and the click installs exactly that', async () => {
    answer.sent = []
    answer.result = {
      type: 'success',
      data: {
        action: 'checkVersions',
        ok: true,
        newer: { support: '0.6.2', traces: '2.1.0' },
        storeFailed: null,
        failed: { brand: { error: 'could not list the releases', agent: { attempted: 'x', nextSteps: [] } } },
      },
    }
    render(PluginsPage, versioned())
    await expect.element(page.getByTestId('plugins-core-versions')).not.toBeInTheDocument()
    await page.getByTestId('plugins-check').click()
    await expect.element(page.getByTestId('plugin-traces')).toHaveTextContent('Update to 2.1.0')
    await expect.element(page.getByTestId('plugin-brand').getByRole('alert')).toHaveTextContent('could not list the releases')
    await expect.element(page.getByTestId('plugins-none-newer')).not.toBeInTheDocument()
    await page.getByRole('button', { name: 'Update to 0.6.2' }).click()
    expect(answer.sent).toEqual([{ action: '?/checkVersions' }, { action: '?/install', module_id: 'support', version: '0.6.2' }])
  })

  it('once the newer version runs, its update is no longer offered; the older one is', async () => {
    answer.result = { type: 'success', data: { newer: { support: '0.6.2' }, failed: {}, storeFailed: null } }
    const { rerender } = render(PluginsPage, versioned())
    await page.getByTestId('plugins-check').click()
    await expect.element(page.getByTestId('plugin-update-support')).toBeInTheDocument()
    await rerender(props(null, [row('support', 'Support', { release: { version: '0.6.2', back: '0.6.1' } })]))
    await expect.element(page.getByTestId('plugin-update-support')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('plugin-back-support')).toHaveTextContent('Go back to 0.6.1')
  })

  it('says so when nothing is newer', async () => {
    answer.result = { type: 'success', data: { newer: {}, failed: {}, storeFailed: null } }
    render(PluginsPage, versioned())
    await page.getByTestId('plugins-check').click()
    await expect.element(page.getByTestId('plugins-none-newer')).toHaveTextContent('Every module is on its newest version.')
  })
})
