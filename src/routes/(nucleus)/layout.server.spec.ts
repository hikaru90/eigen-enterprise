import { describe, expect, it, vi } from 'vitest'
import { InMemoryActivationStore } from '$lib/kernel/modules'

const { kernelHolder, journeyRows, profile, roleMock } = vi.hoisted(() => ({
  kernelHolder: { kernel: null as unknown },
  journeyRows: [] as Array<{ status: string; state: unknown }>,
  profile: { row: null as null | { name: string | null; logo: { sha256: string; mime: 'image/png' } | null } },
  roleMock: vi.fn(async (_id: string): Promise<string | null> => 'owner'),
}))

// The help bubble's EE_SUPPORT_PASS is read from $env/dynamic/private, which Vitest fills once at
// start-up; the specs below set the pass per case, so the module reads the live process env.
vi.mock('$env/dynamic/private', () => ({ env: process.env }))
vi.mock('$lib/server/company/store', () => {
  const store = () => ({ get: async () => (profile.row ? { ...profile.row, updatedBy: 'u', updatedAt: new Date() } : null) })
  // The company identity reads through companyDb() (overview/sources.ts), so dbCompanyProfileStore.
  return { companyProfileStore: store, dbCompanyProfileStore: store }
})
vi.mock('$lib/server/auth/user-role', () => ({ getUserRole: roleMock }))
// The top bar's Make a wish button is the Make a wish module's embed (contribute.wish-button).
const { embedMock } = vi.hoisted(() => ({ embedMock: vi.fn(async (_event: unknown, name: string) => ({ embed: name })) }))
vi.mock('$lib/module-host/embed', () => ({ loadEmbed: embedMock }))

vi.mock('$lib/server/boot', async () => {
  const index = await import('../../../modules/index')
  return { appKernel: async () => index.bootstrapKernel() }
})
vi.mock('../../../modules/index', () => ({ bootstrapKernel: () => kernelHolder.kernel }))
vi.mock('../../lib/core-modules/orchestrator/brain', () => ({
  WEBSITE_FOUNDING_JOURNEY: { kind: 'website-founding' },
}))
vi.mock('$lib/server/db', () => {
  const db = () => ({
    select: () => ({
      from: () => {
        const chain: Record<string, unknown> = {}
        for (const m of ['where', 'orderBy']) chain[m] = () => chain
        chain.limit = async () => journeyRows
        return chain
      },
    }),
  })
  // Company-level reads (the founding journey) go through companyDb() (overview/sources.ts).
  return { getDb: db, companyDb: db }
})

const { readiness } = vi.hoisted(() => ({
  readiness: vi.fn(async (_userId: string) => ({ ready: false, missing: 'endpoint_key' }) as const),
}))
vi.mock('$lib/server/llm/speech-readiness', () => ({ speechToTextReadiness: readiness }))

// Messages (an official module) answers the unread seed through its `messages.chat` port.
vi.mock('$lib/module-host/ports', async (orig) => ({
  ...(await orig<typeof import('$lib/module-host/ports')>()),
  getPort: async (name: string) => {
    if (name !== 'messages.chat') throw new Error(`unexpected port ${name}`)
    return { unreadSeed: async () => ({ cursor: 41, byConversation: { c1: 2, c2: 0 } }) }
  },
}))

// The person's own "Disable mouse movement sharing" (user_preference.share_cursor).
vi.mock('$lib/server/presence/cursor-sharing', () => ({ cursorSharing: async () => ({ get: async () => false }) }))

// The sidebar's numbers and marks (shell.attention as the person): its own spec covers the reads.

import { load } from './+layout.server'

async function kernel(active: string[]) {
  const activations = new InMemoryActivationStore()
  for (const id of active) await activations.set(id, true)
  return {
    modules: {
      list: () => [
        { id: 'website', name: 'Website' },
        { id: 'owlery', name: 'Email' },
        { id: 'repo', name: 'Repo' },
      ],
    },
    activations,
  }
}

const event = (user: { id: string } | null) => ({ parent: async () => ({}), locals: { user }, url: new URL('http://os.test/') }) as unknown as Parameters<typeof load>[0]

describe('(nucleus) layout load', () => {
  it('carries no shell for signed-out visitors', async () => {
    kernelHolder.kernel = await kernel([])
    expect(await load(event(null))).toEqual({ shell: null })
  })

  it('builds the nav from the module registry and activation state', async () => {
    kernelHolder.kernel = await kernel(['website', 'owlery'])
    journeyRows.splice(0, journeyRows.length, { status: 'active', state: { answers: { company_name: ' Kindred ' } } })
    const data = (await load(event({ id: 'owner' }))) as { shell: import('$lib/shell/nav').ShellData }
    expect(data.shell.companyName).toBe('Kindred')
    // No AI Co-workers entry: it is a Company section (d432ec2c).
    expect(data.shell.nav.items.map((m) => [m.id, m.active])).toEqual([
      ['website', true],
      ['owlery', true],
      ['repo', false],
      ['company', true],
      ['settings', true],
    ])
  })

  it('opens the call feed and the presence beat only for plugins that are on (round 4 W7: no retry loop against the plugin gate)', async () => {
    kernelHolder.kernel = await kernel(['calls'])
    const on = (await load(event({ id: 'owner' }))) as { liveFeeds: { calls: boolean; presence: boolean } }
    expect(on.liveFeeds).toEqual({ calls: true, presence: false })
    kernelHolder.kernel = await kernel(['messages', 'calls'])
    const both = (await load(event({ id: 'owner' }))) as { liveFeeds: { calls: boolean; presence: boolean } }
    expect(both.liveFeeds).toEqual({ calls: true, presence: true })
  })

  it('seeds the sidebar Messages counter only while Messages is on (wish f397009a)', async () => {
    kernelHolder.kernel = await kernel(['messages'])
    const on = (await load(event({ id: 'owner' }))) as { messagesUnread?: unknown }
    expect(on.messagesUnread).toEqual({ cursor: 41, byConversation: { c1: 2, c2: 0 } })
    kernelHolder.kernel = await kernel([])
    expect(((await load(event({ id: 'owner' }))) as { messagesUnread?: unknown }).messagesUnread).toBeUndefined()
  })

  it('hands the person’s mouse movement sharing over only while Messages, which owns presence, is on', async () => {
    kernelHolder.kernel = await kernel(['messages'])
    expect(((await load(event({ id: 'owner' }))) as { cursorShared?: boolean }).cursorShared).toBe(false)
    kernelHolder.kernel = await kernel([])
    expect(((await load(event({ id: 'owner' }))) as { cursorShared?: boolean }).cursorShared).toBeUndefined()
  })

  it('does not stream the sidebar figures: a streamed answer would turn a page 404 into a 200 (the layout fetches them)', async () => {
    kernelHolder.kernel = await kernel([])
    const data = (await load(event({ id: 'member-1' }))) as Record<string, unknown>
    expect(Object.values(data).some((v) => v instanceof Promise)).toBe(false)
  })

  it('places the Make a wish button: the contribute.wish-button embed, with this layout’s event', async () => {
    kernelHolder.kernel = await kernel(['website'])
    const ev = event({ id: 'owner' })
    const data = (await load(ev)) as { shell: import('$lib/shell/nav').ShellData }
    expect(data.shell.wish).toEqual({ embed: 'contribute.wish-button' })
    expect(embedMock).toHaveBeenCalledWith(ev, 'contribute.wish-button')
  })

  it('tells the shell whether the Assistant is on: its top bar and panel exist only then (round 5)', async () => {
    kernelHolder.kernel = await kernel(['assistant'])
    const on = (await load(event({ id: 'owner' }))) as { shell: import('$lib/shell/nav').ShellData }
    expect(on.shell.assistant).toBe(true)
    kernelHolder.kernel = await kernel([])
    const off = (await load(event({ id: 'owner' }))) as {
      shell: import('$lib/shell/nav').ShellData
    }
    expect(off.shell.assistant).toBe(false)
  })

  it('names the company and shows its logo from Settings → Company once set there', async () => {
    kernelHolder.kernel = await kernel([])
    journeyRows.splice(0, journeyRows.length, { status: 'active', state: { answers: { company_name: 'Kindred' } } })
    profile.row = { name: 'Kindred Digital Labs', logo: { sha256: 'c'.repeat(64), mime: 'image/png' } }
    const data = (await load(event({ id: 'owner' }))) as { shell: import('$lib/shell/nav').ShellData }
    profile.row = null
    expect(data.shell.companyName).toBe('Kindred Digital Labs')
    expect(data.shell.companyLogo).toBe(`/api/company/logo/${'c'.repeat(64)}`)
  })

  it('hands the shell one capability set and leaves pages a member cannot open out of the nav', async () => {
    kernelHolder.kernel = await kernel(['website', 'owlery'])
    roleMock.mockResolvedValueOnce('member')
    const member = (await load(event({ id: 'member-1' }))) as { shell: import('$lib/shell/nav').ShellData }
    expect(roleMock).toHaveBeenCalledWith('member-1')
    expect(Object.values(member.shell.capabilities).some(Boolean)).toBe(false)
    expect(member.shell.nav.items.map((m) => m.id)).toEqual(['owlery', 'repo', 'company', 'settings'])
    const owner = (await load(event({ id: 'owner' }))) as { shell: import('$lib/shell/nav').ShellData }
    expect(owner.shell.capabilities['company.manage']).toBe(true)
    expect(owner.shell.nav.items.map((m) => m.id)).toContain('website')
  })

  it('leaves the company unnamed until the founding journey names it', async () => {
    kernelHolder.kernel = await kernel([])
    journeyRows.splice(0, journeyRows.length)
    const data = (await load(event({ id: 'owner' }))) as { shell: import('$lib/shell/nav').ShellData }
    expect(data.shell.companyName).toBeNull()
    expect(data.shell.companyLogo).toBeNull()
  })

  // The plugin gate (src/hooks.server.ts) marks a page of a switched-off plugin; the shell stays (owner,
  // 2026-12-20): this load answers as usual and the plugin page's own first load refuses it
  // ($lib/server/plugins/page-guard), so (nucleus)/+error.svelte shows the switched-off page inside the shell.
  it.each([false, true])(
    'keeps the shell for a switched-off plugin page (canManage %s): the sidebar and top bar stay',
    async (canManage) => {
      kernelHolder.kernel = await kernel([])
      const pluginOff = { id: 'drive', name: 'Drive', canManage }
      const e = { parent: async () => ({}), locals: { user: { id: 'u1' }, pluginOff }, url: new URL('http://os.test/drive') } as unknown as Parameters<typeof load>[0]
      const data = (await load(e)) as { shell: import('$lib/shell/nav').ShellData | null }
      expect(data.shell).not.toBeNull()
    },
  )

  it('tells every text box whether dictation can work, and what is missing when not', async () => {
    kernelHolder.kernel = await kernel([])
    const data = (await load(event({ id: 'member-1' }))) as { shell: import('$lib/shell/nav').ShellData }
    expect(readiness).toHaveBeenCalledWith('member-1')
    expect(data.shell.dictation).toEqual({ ready: false, missing: 'endpoint_key' })
  })
})

describe('(nucleus) layout load: the help bubble (plan/phase-support-channels.md)', () => {
  const pass = { pass: 'eyJ2IjoxfQ.c2ln', chatOrigin: 'https://one.eigenenterprise.app' }
  const signedIn = () =>
    ({ parent: async () => ({}), locals: { user: { id: 'owner', name: 'Ada', email: 'ada@acme.test' } }, url: new URL('http://os.test/') }) as unknown as Parameters<typeof load>[0]

  it('no pass (self-hosted): no bubble', async () => {
    kernelHolder.kernel = await kernel([])
    delete process.env.EE_SUPPORT_PASS
    expect(((await load(signedIn())) as { support?: unknown }).support).toBeNull()
  })

  it('with a pass: the widget from the chat origin, with the signed-in person', async () => {
    kernelHolder.kernel = await kernel([])
    process.env.EE_SUPPORT_PASS = JSON.stringify(pass)
    try {
      expect(((await load(signedIn())) as { support?: unknown }).support).toEqual({
        ...pass,
        widgetSrc: 'https://one.eigenenterprise.app/pub/support/static/widget.js',
        name: 'Ada',
        email: 'ada@acme.test',
      })
    } finally {
      delete process.env.EE_SUPPORT_PASS
    }
  })

  it('a broken pass fails the load loudly', async () => {
    kernelHolder.kernel = await kernel([])
    process.env.EE_SUPPORT_PASS = '{'
    try {
      await expect(load(signedIn())).rejects.toThrow(/EE_SUPPORT_PASS/)
    } finally {
      delete process.env.EE_SUPPORT_PASS
    }
  })
})
