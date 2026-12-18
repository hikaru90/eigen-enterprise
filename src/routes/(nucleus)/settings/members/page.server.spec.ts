import { describe, expect, it, vi } from 'vitest'

const { roleOf, store, mail, groups, openJoin } = vi.hoisted(() => ({
  roleOf: { value: 'owner' as 'owner' | 'admin' | 'member' },
  store: { current: null as unknown },
  mail: { send: vi.fn(async () => ({})), isConfigured: vi.fn(async () => true) },
  groups: { current: null as unknown },
  openJoin: { current: null as unknown, audit: [] as unknown[] },
}))

vi.mock('$lib/server/members', async () => {
  const service = await import('$lib/server/members/service')
  const { memoryStore } = await import('$lib/server/members/memory-store')
  const groupsMod = await import('$lib/server/members/groups')
  const openJoinMod = await import('$lib/server/members/open-join')
  openJoin.current = openJoinMod.memoryOpenJoinStore()
  groups.current = groupsMod.memoryGroupStore(['o', 'm'])
  const at = new Date('2026-10-21T10:00:00Z')
  store.current = memoryStore([
    { id: 'o', email: 'owner@k.co', name: 'O', role: 'owner', createdAt: at },
    { id: 'm', email: 'm@k.co', name: 'M', role: 'member', createdAt: at },
  ])
  return {
    ...service,
    ...groupsMod,
    ...openJoinMod,
    openJoinDeps: async () => ({ store: openJoin.current, audit: async (e: unknown) => void openJoin.audit.push(e) }),
    memberDeps: async () => ({
      store: store.current,
      mail,
      origin: 'https://os.k.co',
      companyName: 'Kindred',
    }),
    humanActor: async (id: string) => ({ id, role: roleOf.value }),
    groupDeps: async () => ({ groups: groups.current, audit: async () => {} }),
  }
})

const { actions, load, _planDeps, _privacyDeps } = await import('./+page.server')
const privacySetting = { current: { on: false, shownUserIds: [] as string[] } }
_privacyDeps.read = async () => privacySetting.current

const post = (fields: Record<string, string>, userId = 'o') =>
  ({
    locals: { user: { id: userId, email: `${userId}@k.co` } },
    request: new Request('http://x/settings/members', {
      method: 'POST',
      body: new URLSearchParams(fields),
    }),
  }) as never

describe('Settings → Members page', () => {
  it('loads members for the owner', async () => {
    roleOf.value = 'owner'
    const data = (await load({ parent: async () => ({}),  locals: { user: { id: 'o' } } } as never)) as {
      members: Array<{ email: string; role: string }>
      companyName: string
    }
    expect(data.members).toEqual([
      { id: 'o', email: 'owner@k.co', name: 'O', role: 'owner', image: null },
      { id: 'm', email: 'm@k.co', name: 'M', role: 'member', image: null },
    ])
    expect(data.companyName).toBe('Kindred')
  })

  it('shows privacy mode read-only: off, or on with the people who stay shown (real names and addresses)', async () => {
    roleOf.value = 'admin'
    const read = async () => (await load({ parent: async () => ({}), locals: { user: { id: 'o' } } } as never)) as { privacy: unknown }
    privacySetting.current = { on: false, shownUserIds: [] }
    expect((await read()).privacy).toEqual({ on: false, shownPeople: [] })
    privacySetting.current = { on: true, shownUserIds: ['m', 'gone'] }
    expect((await read()).privacy).toEqual({ on: true, shownPeople: [{ id: 'm', name: 'M', email: 'm@k.co' }] })
    privacySetting.current = { on: false, shownUserIds: [] }
  })

  it('is forbidden to members and sends signed-out visitors to sign in', async () => {
    roleOf.value = 'member'
    await expect(load({ parent: async () => ({}),  locals: { user: { id: 'm' } } } as never)).rejects.toMatchObject({
      status: 403,
    })
    await expect(load({ parent: async () => ({}),  locals: { user: null } } as never)).rejects.toMatchObject({
      status: 302,
      location: '/login',
    })
  })

  it('invites, changes roles, and refuses to remove the owner', async () => {
    roleOf.value = 'admin'
    expect(await actions.invite(post({ email: 'n@k.co', role: 'admin' }))).toEqual({
      action: 'invite',
      ok: true,
      inviteUrl: expect.stringMatching(/^https:\/\/os\.k\.co\/invite\?token=.{20,}$/),
      inviteEmail: 'n@k.co',
      emailed: true,
    })
    expect(mail.send).toHaveBeenCalledOnce()
    expect(await actions.setRole(post({ userId: 'm', role: 'admin' }))).toEqual({
      action: 'setRole',
      ok: true,
    })
    const refused = (await actions.remove(post({ userId: 'o' }))) as {
      status: number
      data: { error: string }
    }
    expect(refused.status).toBe(400)
    expect(refused.data.error).toBe("The owner can't be removed.")
    expect((refused.data as unknown as { agent: unknown }).agent).toMatchObject({
      attempted: 'Removing a member (Settings → Members)',
      input: { userId: 'o' },
      nextSteps: expect.arrayContaining([expect.stringContaining('owner_protected')]),
    })
    const badRole = (await actions.invite(post({ email: 'x@k.co', role: 'owner' }))) as {
      status: number
    }
    expect(badRole.status).toBe(400)
  })
})

describe('Settings → Members: groups', () => {
  const postMany = (fields: Array<[string, string]>) =>
    ({
      locals: { user: { id: 'o' } },
      request: new Request('http://x/settings/members', {
        method: 'POST',
        body: new URLSearchParams(fields),
      }),
    }) as never

  it('creates a group with members, renames it, lists it on load, deletes it', async () => {
    roleOf.value = 'owner'
    expect(
      await actions.createGroup(
        postMany([
          ['name', 'Sales'],
          ['description', 'Selling'],
          ['memberIds', 'm'],
        ]),
      ),
    ).toEqual({
      action: 'createGroup',
      ok: true,
    })
    let data = (await load({ parent: async () => ({}),  locals: { user: { id: 'o' } } } as never)) as {
      groups: Array<{ id: string; name: string; memberIds: string[] }>
    }
    expect(data.groups).toMatchObject([{ name: 'Sales', description: 'Selling', memberIds: ['m'] }])
    const id = data.groups[0]!.id
    await actions.updateGroup(
      postMany([
        ['groupId', id],
        ['name', 'Sales EU'],
        ['description', ''],
        ['memberIds', 'o'],
        ['memberIds', 'm'],
      ]),
    )
    data = (await load({ parent: async () => ({}),  locals: { user: { id: 'o' } } } as never)) as typeof data
    expect(data.groups).toMatchObject([{ name: 'Sales EU', memberIds: ['o', 'm'] }])
    expect(await actions.deleteGroup(postMany([['groupId', id]]))).toEqual({
      action: 'deleteGroup',
      ok: true,
    })
  })

  it('a member cannot create groups', async () => {
    roleOf.value = 'member'
    const out = (await actions.createGroup(postMany([['name', 'X']]))) as { status: number }
    expect(out.status).toBe(403)
  })
})

describe('Settings → Members: open join', () => {
  it('loads off by default; the owner switches it on and off (the members.set_open_join service, audited)', async () => {
    roleOf.value = 'owner'
    let data = (await load({ parent: async () => ({}),  locals: { user: { id: 'o' } } } as never)) as { openJoin: boolean }
    expect(data.openJoin).toBe(false)
    expect(await actions.setOpenJoin(post({ on: 'true' }))).toEqual({ action: 'setOpenJoin', ok: true, openJoin: true })
    data = (await load({ parent: async () => ({}),  locals: { user: { id: 'o' } } } as never)) as typeof data
    expect(data.openJoin).toBe(true)
    expect(await actions.setOpenJoin(post({ on: 'false' }))).toEqual({ action: 'setOpenJoin', ok: true, openJoin: false })
    expect(openJoin.audit).toEqual([
      { type: 'members.open_join_changed', principalId: 'o', payload: { openJoin: true, was: false } },
      { type: 'members.open_join_changed', principalId: 'o', payload: { openJoin: false, was: true } },
    ])
  })

  it('refuses anything but true/false, and a member cannot switch it', async () => {
    roleOf.value = 'admin'
    const bad = (await actions.setOpenJoin(post({ on: 'maybe' }))) as { status: number }
    expect(bad.status).toBe(400)
    roleOf.value = 'member'
    const out = (await actions.setOpenJoin(post({ on: 'true' }, 'm'))) as { status: number; data: { error: string } }
    expect(out.status).toBe(403)
    expect(out.data.error).toMatch(/owner or an admin/)
  })
})

describe('the plan is full: the owner accepts the price, then the invite goes out', () => {
  const upgrade = vi.spyOn(_planDeps, 'upgrade').mockResolvedValue()
  const invite = (fields: Record<string, string>) => actions.invite!(post({ role: 'member', ...fields }))

  it('upgrades at exactly the price the owner saw, then invites', async () => {
    roleOf.value = 'owner'
    upgrade.mockClear()
    expect(await invite({ email: 'third@k.co', acceptSeatCents: '3000' })).toMatchObject({ ok: true, inviteEmail: 'third@k.co' })
    expect(upgrade).toHaveBeenCalledExactlyOnceWith({ seatCents: 3000, confirmedBy: 'o@k.co' })
  })
  it('an admin can’t spend the company’s money, and no upgrade happens for an invite that can’t be made', async () => {
    upgrade.mockClear()
    roleOf.value = 'owner'
    for (const email of ['nope', 'm@k.co']) expect(await invite({ email, acceptSeatCents: '3000' })).toMatchObject({ status: 400 })
    expect(await invite({ email: 'x@k.co', acceptSeatCents: 'abc' })).toMatchObject({ status: 400 })
    roleOf.value = 'admin'
    expect(await invite({ email: 'x@k.co', acceptSeatCents: '3000' })).toMatchObject({ status: 403 })
    roleOf.value = 'owner'
    expect(upgrade).not.toHaveBeenCalled()
  })
})

describe('payment and invoices', () => {
  it('sends the owner to the portal; an admin is refused and no link is made', async () => {
    const portal = vi.spyOn(_planDeps, 'portalUrl').mockResolvedValue('https://billing.stripe.com/x')
    roleOf.value = 'owner'
    await expect(actions.billing!(post({}))).rejects.toMatchObject({ status: 303, location: 'https://billing.stripe.com/x' })
    portal.mockClear()
    roleOf.value = 'admin'
    expect(await actions.billing!(post({}))).toMatchObject({ status: 403 })
    expect(portal).not.toHaveBeenCalled()
    roleOf.value = 'owner'
  })
})

describe('Settings → Members: the company language moved to Settings → Company', () => {
  it('has no company-language action here (it is set once, in Settings → Company)', () => {
    expect('setCompanyLanguage' in actions).toBe(false)
  })
})
