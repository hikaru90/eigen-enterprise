import type { Grant } from './types'
import { describe, expect, it, vi } from 'vitest'
import { memoryAccessStore } from './memory-store'
import { createAccess } from './service'

const g = (resourceType: Grant['resourceType'], resourceId: string, subject: Grant['subject'], level: Grant['level']): Grant => ({
  resourceType,
  resourceId,
  subject,
  level,
})

function setup(grants: Grant[] = []) {
  const store = memoryAccessStore({
    users: { o: 'owner', a: 'admin', m: 'member', n: 'member', s: 'member' },
    groups: { sales: ['s'], dev: ['n'] },
    grants,
  })
  const audit = vi.fn(async () => {})
  const known = new Set(['f-root', 'f-sub', 'f-leaf', 'doc', 'general', 'secret'])
  const exists = async (id: string) => known.has(id)
  const access = createAccess({ store, audit, resolvers: { folder: exists, file: exists, channel: exists } })
  return { store, audit, access }
}

describe('canAccess', () => {
  it('owner and admin always manage; members get nothing without a grant', async () => {
    const { access } = setup()
    expect(await access.canAccess('o', 'channel', 'secret', 'manage')).toBe(true)
    expect(await access.canAccess('a', 'file', 'doc', 'manage')).toBe(true)
    expect(await access.canAccess('m', 'channel', 'secret', 'view')).toBe(false)
  })

  it('a direct user grant gives that level and everything below it, nothing above', async () => {
    const { access } = setup([g('file', 'doc', { kind: 'user', userId: 'm' }, 'edit')])
    expect(await access.canAccess('m', 'file', 'doc', 'view')).toBe(true)
    expect(await access.canAccess('m', 'file', 'doc', 'edit')).toBe(true)
    expect(await access.canAccess('m', 'file', 'doc', 'manage')).toBe(false)
    expect(await access.canAccess('n', 'file', 'doc', 'view')).toBe(false)
  })

  it('group grants apply to the group members only', async () => {
    const { access } = setup([g('channel', 'secret', { kind: 'group', groupId: 'sales' }, 'view')])
    expect(await access.canAccess('s', 'channel', 'secret', 'view')).toBe(true)
    expect(await access.canAccess('n', 'channel', 'secret', 'view')).toBe(false)
  })

  it('a company grant applies to every member', async () => {
    const { access } = setup([g('channel', 'general', { kind: 'company' }, 'edit')])
    for (const u of ['m', 'n', 's']) expect(await access.canAccess(u, 'channel', 'general', 'edit')).toBe(true)
    expect(await access.canAccess('m', 'channel', 'general', 'manage')).toBe(false)
  })

  it('the strongest applicable grant wins (company view + group manage → manage)', async () => {
    const { access } = setup([
      g('folder', 'f-root', { kind: 'company' }, 'view'),
      g('folder', 'f-root', { kind: 'group', groupId: 'sales' }, 'manage'),
    ])
    expect(await access.canAccess('s', 'folder', 'f-root', 'manage')).toBe(true)
    expect(await access.canAccess('m', 'folder', 'f-root', 'manage')).toBe(false)
  })

  it('folder grants inherit to children through the chain argument (nearest parent first)', async () => {
    const { access } = setup([
      g('folder', 'f-root', { kind: 'group', groupId: 'sales' }, 'view'),
      g('folder', 'f-sub', { kind: 'user', userId: 'm' }, 'edit'),
    ])
    const chain = { ancestors: ['f-sub', 'f-root'] }
    expect(await access.canAccess('s', 'file', 'doc', 'view', chain)).toBe(true)
    expect(await access.canAccess('s', 'file', 'doc', 'edit', chain)).toBe(false)
    expect(await access.canAccess('m', 'file', 'doc', 'edit', chain)).toBe(true)
    expect(await access.canAccess('m', 'folder', 'f-leaf', 'edit', { ancestors: ['f-sub', 'f-root'] })).toBe(true)
    // Without the chain the file's own grants are all that count.
    expect(await access.canAccess('s', 'file', 'doc', 'view')).toBe(false)
    // Grants on a sibling or a child never flow upward.
    expect(await access.canAccess('m', 'folder', 'f-root', 'view')).toBe(false)
  })

  it('a grant on a channel id never leaks to a folder or file with the same id', async () => {
    const { access } = setup([g('channel', 'doc', { kind: 'company' }, 'manage')])
    expect(await access.canAccess('m', 'file', 'doc', 'view')).toBe(false)
  })

  it('fails closed: unknown user, unknown resource, empty ids, bad level', async () => {
    const { access } = setup([g('file', 'doc', { kind: 'company' }, 'view'), g('file', 'gone', { kind: 'company' }, 'view')])
    expect(await access.canAccess('ghost', 'file', 'doc', 'view')).toBe(false)
    expect(await access.canAccess('o', 'file', 'gone', 'view')).toBe(false)
    expect(await access.canAccess('m', 'file', 'gone', 'view')).toBe(false)
    expect(await access.canAccess('', 'file', 'doc', 'view')).toBe(false)
    expect(await access.canAccess('m', 'file', '', 'view')).toBe(false)
    expect(await access.canAccess('m', 'file', 'doc', 'own' as never)).toBe(false)
    expect(await access.canAccess('m', 'drive' as never, 'doc', 'view')).toBe(false)
  })

  it('a removed member loses access even though a group still lists nothing for them', async () => {
    const { access, store } = setup([g('channel', 'general', { kind: 'company' }, 'view')])
    delete store.users.m
    expect(await access.canAccess('m', 'channel', 'general', 'view')).toBe(false)
  })

  it('throws for an unregistered resource type and a chain on a channel', async () => {
    const store = memoryAccessStore({ users: { m: 'member' } })
    const access = createAccess({ store, audit: async () => {} })
    await expect(access.canAccess('m', 'file', 'x', 'view')).rejects.toThrow(/no resolver registered for resource type "file"/)
    access.registerResourceResolver('file', async () => true)
    expect(await access.canAccess('m', 'file', 'x', 'view')).toBe(false)
    const { access: a2 } = setup()
    await expect(a2.canAccess('m', 'channel', 'general', 'view', { ancestors: ['f-root'] })).rejects.toThrow(/no folder chain/)
  })
})

describe('canAccessMany (one check over many flat resources)', () => {
  it('answers exactly as canAccess for each id: role, user, group and company grants, unknown ids', async () => {
    const grants = [
      g('channel', 'general', { kind: 'company' }, 'edit'),
      g('channel', 'secret', { kind: 'group', groupId: 'sales' }, 'view'),
      g('channel', 'gone', { kind: 'company' }, 'manage'),
    ]
    const { access } = setup(grants)
    const ids = ['general', 'secret', 'gone', '']
    for (const user of ['o', 'm', 's', 'ghost', ''])
      for (const level of ['view', 'edit', 'manage'] as const) {
        const one = new Set<string>()
        for (const id of ids) if (await access.canAccess(user, 'channel', id, level)) one.add(id)
        expect(await access.canAccessMany(user, 'channel', ids, level), `${user} ${level}`).toEqual(one)
      }
  })

  it('reads the role, the groups and the grants once for all ids', async () => {
    const { access, store } = setup([g('channel', 'general', { kind: 'company' }, 'view')])
    const role = vi.spyOn(store, 'userRole')
    const groups = vi.spyOn(store, 'groupIdsOf')
    const grantsOn = vi.spyOn(store, 'grantsOn')
    expect(await access.canAccessMany('m', 'channel', ['general', 'secret'], 'view')).toEqual(new Set(['general']))
    expect([role.mock.calls.length, groups.mock.calls.length, grantsOn.mock.calls.length]).toEqual([1, 1, 1])
  })

  it('uses the batch resolver when the owning module registered one', async () => {
    const store = memoryAccessStore({ users: { m: 'member' }, grants: [g('channel', 'a', { kind: 'company' }, 'view'), g('channel', 'b', { kind: 'company' }, 'view')] })
    const access = createAccess({ store, audit: async () => {} })
    const one = vi.fn(async () => true)
    const many = vi.fn(async (ids: readonly string[]) => new Set(ids.filter((id) => id === 'a')))
    access.registerResourceResolver('channel', one, many)
    expect(await access.canAccessMany('m', 'channel', ['a', 'b'], 'view')).toEqual(new Set(['a']))
    expect(many).toHaveBeenCalledTimes(1)
    expect(one).not.toHaveBeenCalled()
  })

  it('fails closed on a bad level or type; throws for an unregistered type', async () => {
    const { access } = setup([g('channel', 'general', { kind: 'company' }, 'view')])
    expect(await access.canAccessMany('m', 'channel', ['general'], 'own' as never)).toEqual(new Set())
    expect(await access.canAccessMany('m', 'drive' as never, ['general'], 'view')).toEqual(new Set())
    expect(await access.canAccessMany('m', 'channel', [], 'view')).toEqual(new Set())
    const bare = createAccess({ store: memoryAccessStore({ users: { m: 'member' } }), audit: async () => {} })
    await expect(bare.canAccessMany('m', 'file', ['x'], 'view')).rejects.toThrow(/no resolver registered for resource type "file"/)
  })
})

describe('effectiveLevels (many resources with their folder chains, in one read)', () => {
  const grants = [
    g('folder', 'f-root', { kind: 'group', groupId: 'sales' }, 'view'),
    g('folder', 'f-sub', { kind: 'user', userId: 'm' }, 'edit'),
    g('file', 'doc', { kind: 'company' }, 'view'),
    g('file', 'gone', { kind: 'company' }, 'manage'),
    g('channel', 'doc', { kind: 'company' }, 'manage'),
  ]
  const refs = [
    { resourceType: 'folder' as const, resourceId: 'f-root', ancestors: [] },
    { resourceType: 'folder' as const, resourceId: 'f-sub', ancestors: ['f-root'] },
    { resourceType: 'folder' as const, resourceId: 'f-leaf', ancestors: ['f-sub', 'f-root'] },
    { resourceType: 'file' as const, resourceId: 'doc', ancestors: ['f-leaf', 'f-sub', 'f-root'] },
    { resourceType: 'file' as const, resourceId: 'gone', ancestors: [] },
    { resourceType: 'channel' as const, resourceId: 'secret', ancestors: [] },
  ]

  it('answers exactly as effectiveLevel for each resource: role, user, group, company, chain, unknown ids and users', async () => {
    const { access } = setup(grants)
    for (const user of ['o', 'a', 'm', 'n', 's', 'ghost', '']) {
      const many = await access.effectiveLevels(user, refs)
      for (const r of refs) {
        const one = await access.effectiveLevel(user, r.resourceType, r.resourceId, { ancestors: r.ancestors })
        expect(many.get(`${r.resourceType}:${r.resourceId}`) ?? null, `${user} ${r.resourceId}`).toBe(one)
      }
    }
  })

  it('reads the role, the groups and the grants once for all resources', async () => {
    const { access, store } = setup(grants)
    const role = vi.spyOn(store, 'userRole')
    const groups = vi.spyOn(store, 'groupIdsOf')
    const grantsOn = vi.spyOn(store, 'grantsOn')
    await access.effectiveLevels('s', refs)
    expect([role.mock.calls.length, groups.mock.calls.length, grantsOn.mock.calls.length]).toEqual([1, 1, 1])
  })

  it('throws for a chain on a channel, like effectiveLevel', async () => {
    const { access } = setup(grants)
    await expect(access.effectiveLevels('m', [{ resourceType: 'channel', resourceId: 'secret', ancestors: ['f-root'] }])).rejects.toThrow(/channels have no folder chain/)
  })
})

describe('grantedResources (what a grant names the user on)', () => {
  it('lists the resources of these types with a grant to the user, one of their groups or the company; owner/admin see everything', async () => {
    const { access } = setup([
      g('folder', 'f-root', { kind: 'group', groupId: 'sales' }, 'view'),
      g('folder', 'f-sub', { kind: 'user', userId: 'm' }, 'edit'),
      g('file', 'doc', { kind: 'company' }, 'view'),
      g('channel', 'general', { kind: 'company' }, 'view'),
      g('file', 'x', { kind: 'user', userId: 'n' }, 'view'),
    ])
    const ids = async (u: string) => {
      const r = await access.grantedResources(u, ['folder', 'file'])
      return { everything: r.everything, ids: r.resources.map((x) => `${x.resourceType}:${x.resourceId}`).sort() }
    }
    expect(await ids('s')).toEqual({ everything: false, ids: ['file:doc', 'folder:f-root'] })
    expect(await ids('m')).toEqual({ everything: false, ids: ['file:doc', 'folder:f-sub'] })
    expect((await ids('o')).everything).toBe(true)
    expect((await ids('a')).everything).toBe(true)
    expect(await ids('ghost')).toEqual({ everything: false, ids: [] })
  })
})

describe('setGrants / listGrants', () => {
  it('manage-level only; replaces the set; audits before/after as a kernel event', async () => {
    const { access, audit } = setup([g('folder', 'f-root', { kind: 'user', userId: 'm' }, 'manage')])
    await expect(
      access.setGrants('n', 'folder', 'f-root', [{ subject: { kind: 'company' }, level: 'view' }]),
    ).rejects.toThrow(/Only people who manage this/)
    expect(audit).not.toHaveBeenCalled()

    const out = await access.setGrants('m', 'folder', 'f-root', [
      { subject: { kind: 'user', userId: 'm' }, level: 'manage' },
      { subject: { kind: 'group', groupId: 'sales' }, level: 'edit' },
      { subject: { kind: 'company' }, level: 'view' },
    ])
    expect(out).toHaveLength(3)
    expect(await access.canAccess('s', 'folder', 'f-root', 'edit')).toBe(true)
    expect(audit).toHaveBeenCalledWith({
      type: 'access.grants_set',
      principalId: 'm',
      payload: {
        resourceType: 'folder',
        resourceId: 'f-root',
        before: [{ subject: 'user:m', level: 'manage' }],
        after: [
          { subject: 'user:m', level: 'manage' },
          { subject: 'group:sales', level: 'edit' },
          { subject: 'company', level: 'view' },
        ],
      },
    })
    expect((await access.listGrants('n', 'folder', 'f-root')).map((x) => x.level)).toEqual(['manage', 'edit', 'view'])
  })

  it('a manager of a parent folder may set grants on a child through the chain', async () => {
    const { access } = setup([g('folder', 'f-root', { kind: 'group', groupId: 'dev' }, 'manage')])
    await access.setGrants('n', 'file', 'doc', [{ subject: { kind: 'user', userId: 'm' }, level: 'view' }], { ancestors: ['f-root'] })
    expect(await access.canAccess('m', 'file', 'doc', 'view')).toBe(true)
  })

  it('rejects unknown subjects, duplicates and bad levels without writing', async () => {
    const { access, store, audit } = setup()
    await expect(access.setGrants('o', 'file', 'doc', [{ subject: { kind: 'user', userId: 'ghost' }, level: 'view' }])).rejects.toThrow(/no such member/)
    await expect(access.setGrants('o', 'file', 'doc', [{ subject: { kind: 'group', groupId: 'nope' }, level: 'view' }])).rejects.toThrow(/no such group/)
    await expect(
      access.setGrants('o', 'file', 'doc', [
        { subject: { kind: 'company' }, level: 'view' },
        { subject: { kind: 'company' }, level: 'edit' },
      ]),
    ).rejects.toThrow(/listed twice/)
    await expect(access.setGrants('o', 'file', 'doc', [{ subject: { kind: 'company' }, level: 'all' as never }])).rejects.toThrow(/unknown access level/)
    expect(store.grants).toEqual([])
    expect(audit).not.toHaveBeenCalled()
  })

  it('listGrants needs view; nobody lists grants of an unknown resource', async () => {
    const { access } = setup()
    await expect(access.listGrants('m', 'file', 'doc')).rejects.toThrow(/don't have access/)
    await expect(access.listGrants('o', 'file', 'missing')).rejects.toThrow(/don't have access/)
    expect(await access.listGrants('o', 'file', 'doc')).toEqual([])
  })
})

describe('initializeGrants (a creator sets the first grants of a new resource)', () => {
  it('a member creator sets the first set, audited as them; afterwards only managers change it', async () => {
    const { access, audit } = setup()
    expect(await access.canAccess('m', 'folder', 'f-root', 'manage')).toBe(false)
    await access.initializeGrants('m', 'folder', 'f-root', [{ subject: { kind: 'user', userId: 'm' }, level: 'manage' }])
    expect(await access.canAccess('m', 'folder', 'f-root', 'manage')).toBe(true)
    expect(audit).toHaveBeenCalledWith({
      type: 'access.grants_set',
      principalId: 'm',
      payload: { resourceType: 'folder', resourceId: 'f-root', before: [], after: [{ subject: 'user:m', level: 'manage' }] },
    })
    await expect(access.initializeGrants('n', 'folder', 'f-root', [{ subject: { kind: 'company' }, level: 'view' }])).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('fails closed: unknown creator, unknown resource, invalid subjects', async () => {
    const { access, audit } = setup()
    await expect(access.initializeGrants('ghost', 'file', 'doc', [])).rejects.toMatchObject({ code: 'forbidden' })
    await expect(access.initializeGrants('m', 'file', 'nope', [])).rejects.toMatchObject({ code: 'forbidden' })
    await expect(access.initializeGrants('m', 'file', 'doc', [{ subject: { kind: 'user', userId: 'ghost' }, level: 'view' }])).rejects.toMatchObject({
      code: 'invalid_grant',
    })
    expect(audit).not.toHaveBeenCalled()
  })
})

describe('participant-only folders (a DM’s attachments)', () => {
  function closed() {
    const s = setup([g('folder', 'f-sub', { kind: 'user', userId: 'm' }, 'edit')])
    s.store.participantOnly.add('f-sub')
    return s
  }

  it('the owner/admin override stops at the folder and everything in it; its grants still apply', async () => {
    const { access } = closed()
    for (const who of ['o', 'a']) {
      expect(await access.canAccess(who, 'folder', 'f-sub', 'view')).toBe(false)
      expect(await access.canAccess(who, 'file', 'doc', 'view', { ancestors: ['f-leaf', 'f-sub', 'f-root'] })).toBe(false)
      expect(await access.canAccess(who, 'folder', 'f-root', 'manage')).toBe(true)
      expect(await access.canAccess(who, 'file', 'doc', 'manage', { ancestors: ['f-root'] })).toBe(true)
    }
    expect(await access.canAccess('m', 'file', 'doc', 'edit', { ancestors: ['f-sub', 'f-root'] })).toBe(true)
    await expect(access.listGrants('a', 'folder', 'f-sub')).rejects.toMatchObject({ code: 'forbidden' })
    await expect(access.setGrants('o', 'folder', 'f-sub', [])).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('the batch reads answer the same', async () => {
    const { access } = closed()
    const levels = await access.effectiveLevels('a', [
      { resourceType: 'file', resourceId: 'doc', ancestors: ['f-sub', 'f-root'] },
      { resourceType: 'folder', resourceId: 'f-root' },
    ])
    expect([...levels]).toEqual([['folder:f-root', 'manage']])
    expect([...(await access.effectiveLevels('m', [{ resourceType: 'file', resourceId: 'doc', ancestors: ['f-sub'] }]))]).toEqual([['file:doc', 'edit']])
    expect(await access.canAccessMany('o', 'folder', ['f-sub', 'f-root'], 'view')).toEqual(new Set(['f-root']))
    expect(await access.canAccessMany('m', 'folder', ['f-sub', 'f-root'], 'view')).toEqual(new Set(['f-sub']))
  })
})
