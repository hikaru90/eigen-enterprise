import { wordFact, type StoredFact } from '$lib/i18n/stored-fact'
import { describe, expect, it, vi } from 'vitest'
import { memoryBackupEmailStore } from '$lib/server/auth/backup-email'
import { memoryGroupStore } from '$lib/server/members/groups'
import { memoryLanguageStore } from '$lib/server/members/language'
import { memoryStore } from '$lib/server/members/memory-store'
import { memoryOpenJoinStore } from '$lib/server/members/open-join'
import { createMembersTools } from './tools'

const at = new Date('2026-10-21T10:00:00Z')

function setup() {
  const store = memoryStore([
    { id: 'o', email: 'owner@k.co', name: 'O', role: 'owner', kind: 'human', createdAt: at },
    { id: 'm', email: 'm@k.co', name: 'M', role: 'member', kind: 'human', createdAt: at },
    {
      id: 'cw',
      email: 'mara.cw000000@coworker.invalid',
      name: 'Mara',
      role: 'member',
      kind: 'coworker',
      createdAt: at,
    },
  ])
  const mail = { send: vi.fn(async () => ({})), isConfigured: vi.fn(async () => true) }
  const groups = memoryGroupStore(['o', 'm'])
  const audit = vi.fn(async () => {})
  const tools = createMembersTools({
    deps: async () => ({ store, mail, origin: 'https://os.k.co', companyName: 'K', now: () => at }),
    groupDeps: async () => ({ groups, audit }),
    actor: async (ctx) =>
      ctx.principal.kind === 'human'
        ? { id: ctx.principal.id, role: 'member' }
        : { id: ctx.principal.id, role: 'admin' },
  })
  const tool = (name: string) => tools.find((t) => t.name === name)!
  const agent = {
    principal: { id: 'agent:1', kind: 'agent' as const, roles: ['agent'] },
    requestId: 'r',
  }
  return { store, mail, tool, agent, groups, audit }
}

describe('members.* tools', () => {
  it('declares read/mutate classes, approval risk and activity sentences', () => {
    const { tool } = setup()
    expect(tool('members.list').auditClass).toBe('read')
    expect(tool('members.invite')).toMatchObject({
      auditClass: 'external',
      approvalRisk: 'external',
    })
    expect(tool('members.set_role')).toMatchObject({
      auditClass: 'mutate',
      approvalRisk: 'internal',
    })
    expect(wordFact(tool('members.invite').activity!({ email: 'a@b.co', role: 'admin' }, undefined) as StoredFact, 'en')).toBe(
      'Invited a@b.co as an admin',
    )
    expect(
      wordFact(tool('members.set_role').activity!({ user_id: 'm', role: 'admin' }, { email: 'm@k.co' }) as StoredFact, 'en'),
    ).toBe("Changed m@k.co's role to admin")
  })

  it('the agent lists, invites and changes roles, but never the owner', async () => {
    const { tool, agent, mail, store } = setup()
    const list = (await tool('members.list').handler(agent, {})) as {
      members: Array<{ role: string; kind: string }>
    }
    expect(list.members.map((m) => `${m.role}:${m.kind}`)).toEqual([
      'owner:human',
      'member:human',
      'member:coworker',
    ])
    const out = await tool('members.invite').handler(agent, { email: 'n@k.co', role: 'member' })
    expect(out).toMatchObject({ email: 'n@k.co', role: 'member' })
    expect(JSON.stringify(out)).not.toMatch(/token/)
    expect(mail.send).toHaveBeenCalledOnce()
    await tool('members.set_role').handler(agent, { user_id: 'm', role: 'admin' })
    expect((await store.getMember('m'))!.role).toBe('admin')
    await expect(
      tool('members.set_role').handler(agent, { user_id: 'o', role: 'member' }),
    ).rejects.toThrow(/owner's role/)
  })

  it('an AI co-worker keeps its member role and is removed through coworkers.remove', async () => {
    const { tool, agent, store } = setup()
    await expect(
      tool('members.set_role').handler(agent, { user_id: 'cw', role: 'admin' }),
    ).rejects.toMatchObject({ code: 'coworker_protected' })
    await expect(tool('members.remove').handler(agent, { user_id: 'cw' })).rejects.toThrow(
      /coworkers\.remove/,
    )
    expect(await store.getMember('cw')).toMatchObject({ role: 'member', kind: 'coworker' })
  })

  it('a person acts with their own role: a member cannot invite', async () => {
    const { tool } = setup()
    const human = {
      principal: { id: 'm', kind: 'human' as const, roles: ['admin'] },
      requestId: 'r',
    }
    await expect(
      tool('members.invite').handler(human, { email: 'n@k.co', role: 'member' }),
    ).rejects.toThrow(/owner or an admin/)
  })
})

describe('members group tools', () => {
  it('declares read/mutate classes and approval risks', () => {
    const { tool } = setup()
    expect(tool('members.group_list').auditClass).toBe('read')
    expect(tool('members.group_create')).toMatchObject({
      auditClass: 'mutate',
      approvalRisk: 'internal',
    })
    expect(tool('members.group_update')).toMatchObject({
      auditClass: 'mutate',
      approvalRisk: 'internal',
    })
    expect(tool('members.group_delete')).toMatchObject({
      auditClass: 'mutate',
      approvalRisk: 'destructive',
    })
    expect(wordFact(tool('members.group_create').activity!({ name: 'Sales' }, undefined) as StoredFact, 'en')).toBe(
      'Created the group Sales',
    )
  })

  it('the agent creates, updates, lists and deletes groups (audited)', async () => {
    const { tool, agent, audit } = setup()
    const g = (await tool('members.group_create').handler(agent, {
      name: 'Sales',
      member_ids: ['m'],
    })) as { id: string }
    await tool('members.group_update').handler(agent, { group_id: g.id, description: 'EU sales' })
    expect(await tool('members.group_list').handler(agent, {})).toEqual([
      { id: g.id, name: 'Sales', description: 'EU sales', memberIds: ['m'] },
    ])
    await tool('members.group_delete').handler(agent, { group_id: g.id })
    expect(await tool('members.group_list').handler(agent, {})).toEqual([])
    expect(audit.mock.calls.map((c) => (c as unknown as [{ type: string }])[0].type)).toEqual([
      'members.group_created',
      'members.group_updated',
      'members.group_deleted',
    ])
  })

  it('a member reads groups but cannot change them', async () => {
    const { tool } = setup()
    const human = {
      principal: { id: 'm', kind: 'human' as const, roles: ['admin'] },
      requestId: 'r',
    }
    expect(await tool('members.group_list').handler(human, {})).toEqual([])
    await expect(tool('members.group_create').handler(human, { name: 'X' })).rejects.toThrow(
      /owner or an admin/,
    )
  })

  it('without company mail the invite tool reports it and still never returns the link', async () => {
    const { tool, agent, mail } = setup()
    mail.isConfigured.mockResolvedValue(false)
    const out = await tool('members.invite').handler(agent, { email: 'n@k.co', role: 'member' })
    expect(mail.send).not.toHaveBeenCalled()
    expect(JSON.stringify(out)).not.toMatch(/token|https?:/)
    expect(out).toMatchObject({ emailed: false, note: expect.stringMatching(/Settings → Members/) })
  })
})

describe('members open join tools', () => {
  function withOpenJoin(role: 'owner' | 'admin' | 'member') {
    const store = memoryOpenJoinStore()
    const audit = vi.fn(async () => {})
    const tools = createMembersTools({
      openJoinDeps: async () => ({ store, audit }),
      actor: async (ctx) =>
        ctx.principal.kind === 'human'
          ? { id: ctx.principal.id, role }
          : { id: ctx.principal.id, role: 'admin' },
    })
    const tool = (name: string) => tools.find((t) => t.name === name)!
    const human = {
      principal: {
        id: 'p',
        kind: 'human' as const,
        roles: [role === 'member' ? 'member' : 'admin'],
      },
      requestId: 'r',
    }
    const agent = {
      principal: { id: 'agent:1', kind: 'agent' as const, roles: ['agent'] },
      requestId: 'r',
    }
    return { store, audit, tool, human, agent }
  }

  it('declares a read and an approval-gated public switch for owner/admin and the agent only', () => {
    const { tool } = withOpenJoin('owner')
    expect(tool('members.get_open_join')).toMatchObject({
      auditClass: 'read',
      permission: { roles: ['admin', 'agent'] },
    })
    expect(tool('members.set_open_join')).toMatchObject({
      auditClass: 'mutate',
      approvalRisk: 'public',
      permission: { roles: ['admin', 'agent'] },
    })
    expect(wordFact(tool('members.set_open_join').activity!({ on: true }, undefined) as StoredFact, 'en')).toBe(
      'Opened the company to anyone who verifies their email (open join)',
    )
    expect(wordFact(tool('members.set_open_join').activity!({ on: false }, undefined) as StoredFact, 'en')).toBe(
      'Closed open join: people join by invite only',
    )
  })

  it('the owner reads it (off by default) and switches it, audited', async () => {
    const { tool, human, audit, store } = withOpenJoin('owner')
    expect(await tool('members.get_open_join').handler(human, {})).toEqual({ openJoin: false })
    expect(await tool('members.set_open_join').handler(human, { on: true })).toEqual({
      openJoin: true,
    })
    expect(await store.get()).toBe(true)
    expect(audit).toHaveBeenCalledWith({
      type: 'members.open_join_changed',
      principalId: 'p',
      payload: { openJoin: true, was: false },
    })
  })

  it('a member acts with their own role: they can neither read nor switch it', async () => {
    const { tool, human, store } = withOpenJoin('member')
    await expect(tool('members.get_open_join').handler(human, {})).rejects.toThrow(
      /owner or an admin/,
    )
    await expect(tool('members.set_open_join').handler(human, { on: true })).rejects.toThrow(
      /owner or an admin/,
    )
    expect(await store.get()).toBe(false)
  })

  it('takes exactly {on: boolean}', () => {
    const { tool } = withOpenJoin('owner')
    expect(tool('members.set_open_join').inputSchema.safeParse({ on: 'yes' }).success).toBe(false)
    expect(
      tool('members.set_open_join').inputSchema.safeParse({ on: true, extra: 1 }).success,
    ).toBe(false)
  })
})

describe('members.remove and a person’s own profile', () => {
  function withProfile() {
    const base = setup()
    const writes: unknown[] = []
    const tools = createMembersTools({
      deps: async () => ({
        store: base.store,
        mail: base.mail,
        origin: 'https://os.k.co',
        companyName: 'K',
        now: () => at,
      }),
      actor: async (ctx) => ({
        id: ctx.principal.id,
        role: ctx.principal.kind === 'human' ? 'member' : 'admin',
      }),
      profile: async () => ({
        setCalled: async (userId, name) => void writes.push(['called', userId, name]),
        saveNames: async (userId, names) => void writes.push(['names', userId, names]),
        savePicture: async (userId, bytes, mime) => {
          writes.push(['picture', userId, Array.from(bytes), mime])
          return bytes.length < 3
            ? { ok: false, error: 'The picture is not a WebP image.' }
            : { ok: true }
        },
        profile: async (userId) => ({ userId }),
      }),
    })
    const tool = (name: string) => tools.find((t) => t.name === name)!
    const me = { principal: { id: 'm', kind: 'human' as const, roles: ['member'] }, requestId: 'r' }
    return { ...base, tool, writes, me }
  }

  it('removes a member through the same service, never the owner; a member removes no one', async () => {
    const { tool, agent, store, me } = withProfile()
    expect(tool('members.remove')).toMatchObject({
      auditClass: 'mutate',
      approvalRisk: 'destructive',
    })
    await expect(tool('members.remove').handler(agent, { user_id: 'o' })).rejects.toThrow(
      /owner can.t be removed/,
    )
    await expect(tool('members.remove').handler(me, { user_id: 'm' })).rejects.toThrow(
      /owner or an admin/,
    )
    expect(await tool('members.remove').handler(agent, { user_id: 'm' })).toEqual({
      userId: 'm',
      email: 'm@k.co',
    })
    expect(await store.getMember('m')).toBeNull()
  })

  it('sets what I am called, my names and my picture — always my own', async () => {
    const { tool, writes, me, agent } = withProfile()
    await tool('members.set_my_called').handler(me, { name: '  Ada ' })
    await tool('members.set_my_name').handler(me, { first_name: 'Ada', last_name: 'Lovelace' })
    await tool('members.set_my_picture').handler(me, { image_base64: 'AQID', mime: 'image/webp' })
    expect(writes).toEqual([
      ['called', 'm', 'Ada'],
      ['names', 'm', { ok: true, firstName: 'Ada', lastName: 'Lovelace', name: 'Ada Lovelace' }],
      ['picture', 'm', [1, 2, 3], 'image/webp'],
    ])
    await expect(
      tool('members.set_my_name').handler(me, { first_name: '', last_name: 'L' }),
    ).rejects.toThrow(/First name is required/)
    await expect(
      tool('members.set_my_picture').handler(me, { image_base64: 'AQ==', mime: 'image/webp' }),
    ).rejects.toThrow(/not a WebP/)
    await expect(tool('members.set_my_called').handler(agent, { name: 'X' })).rejects.toThrow(
      /no person/,
    )
  })
})

describe('my backup email (Contribute 979cad5c)', () => {
  function withBackup() {
    const sent: Array<{ to: string; text: string }> = []
    const store = memoryBackupEmailStore()
    const tools = createMembersTools({
      backupEmail: async () => ({
        store,
        primaryEmailOf: async (userId) => (userId === 'm' ? 'm@k.co' : null),
        userIdByEmail: async (email) => (email === 'm@k.co' ? 'm' : null),
        send: async (mail) => void sent.push(mail),
        newCode: () => '424242',
      }),
    })
    const tool = (name: string) => tools.find((t) => t.name === name)!
    const me = { principal: { id: 'm', kind: 'human' as const, roles: ['member'] }, requestId: 'r' }
    const agent = {
      principal: { id: 'orchestrator', kind: 'agent' as const, roles: ['agent'] },
      requestId: 'r',
    }
    return { tool, me, agent, sent }
  }

  it('adds, confirms with the mailed code, reads and removes my own backup address', async () => {
    const { tool, me, sent } = withBackup()
    expect(await tool('members.get_my_backup_email').handler(me, {})).toEqual({ backup: null })
    expect(
      await tool('members.set_my_backup_email').handler(me, { email: 'm@private.test' }),
    ).toEqual({
      backup: { email: 'm@private.test', verified: false },
    })
    expect(sent.map((s) => s.to)).toEqual(['m@private.test'])
    await expect(
      tool('members.verify_my_backup_email').handler(me, { code: '000000' }),
    ).rejects.toThrow(/not right/)
    expect(await tool('members.verify_my_backup_email').handler(me, { code: '424242' })).toEqual({
      backup: { email: 'm@private.test', verified: true },
    })
    expect(await tool('members.get_my_backup_email').handler(me, {})).toEqual({
      backup: { email: 'm@private.test', verified: true },
    })
    expect(await tool('members.remove_my_backup_email').handler(me, {})).toEqual({ backup: null })
    expect(await tool('members.get_my_backup_email').handler(me, {})).toEqual({ backup: null })
  })

  it('belongs to a person: refused for a call that runs as no person', async () => {
    const { tool, agent } = withBackup()
    await expect(
      tool('members.set_my_backup_email').handler(agent, { email: 'x@y.test' }),
    ).rejects.toThrow(/no person/)
    expect(tool('members.set_my_backup_email')).toMatchObject({ auditClass: 'external' })
    expect(tool('members.get_my_backup_email')).toMatchObject({ auditClass: 'read' })
  })
})

describe('my appearance (wish 95027aca: style for a member via the co-worker)', () => {
  function withAppearance() {
    const stored = new Map<string, 'light' | 'dark' | 'system'>()
    const tools = createMembersTools({
      appearance: async () => ({
        get: async (userId) => stored.get(userId) ?? null,
        set: async (userId, theme) => void stored.set(userId, theme),
      }),
    })
    const tool = (name: string) => tools.find((t) => t.name === name)!
    const me = { principal: { id: 'm', kind: 'human' as const, roles: ['member'] }, requestId: 'r' }
    const agent = { principal: { id: 'orchestrator', kind: 'agent' as const, roles: ['agent'] }, requestId: 'r' }
    return { tool, me, agent }
  }

  it('reads, sets and re-reads my own light/dark/system choice', async () => {
    const { tool, me } = withAppearance()
    expect(await tool('members.get_my_appearance').handler(me, {})).toEqual({ appearance: { theme: null } })
    expect(await tool('members.set_my_appearance').handler(me, { theme: 'dark' })).toEqual({ appearance: { theme: 'dark' } })
    expect(await tool('members.get_my_appearance').handler(me, {})).toEqual({ appearance: { theme: 'dark' } })
  })

  it('refuses anything but light, dark or system, and a call that runs as no person', async () => {
    const { tool, me, agent } = withAppearance()
    await expect(tool('members.set_my_appearance').handler(me, { theme: 'neon' })).rejects.toThrow()
    await expect(tool('members.set_my_appearance').handler(agent, { theme: 'dark' })).rejects.toThrow(/no person/)
    expect(tool('members.get_my_appearance')).toMatchObject({ auditClass: 'read' })
    expect(tool('members.set_my_appearance')).toMatchObject({ auditClass: 'mutate' })
  })
})

describe('my mouse movement sharing', () => {
  it('is shared until I disable it, and refuses a call that runs as no person', async () => {
    const stored = new Map<string, boolean>()
    const tools = createMembersTools({
      cursorSharing: async () => ({
        get: async (userId) => stored.get(userId) ?? true,
        set: async (userId, on) => void stored.set(userId, on),
      }),
    })
    const tool = (name: string) => tools.find((t) => t.name === name)!
    const me = { principal: { id: 'm', kind: 'human' as const, roles: ['member'] }, requestId: 'r' }
    const agent = { principal: { id: 'orchestrator', kind: 'agent' as const, roles: ['agent'] }, requestId: 'r' }
    expect(await tool('members.get_my_cursor_sharing').handler(me, {})).toEqual({ cursor: { shared: true } })
    expect(await tool('members.set_my_cursor_sharing').handler(me, { shared: false })).toEqual({ cursor: { shared: false } })
    expect(await tool('members.get_my_cursor_sharing').handler(me, {})).toEqual({ cursor: { shared: false } })
    await expect(tool('members.set_my_cursor_sharing').handler(agent, { shared: false })).rejects.toThrow(/no person/)
  })
})

describe('company language tools (wish 1fa4af6f)', () => {
  function withLanguage(role: 'owner' | 'admin' | 'member') {
    const store = memoryLanguageStore()
    const tools = createMembersTools({
      languageDeps: async () => ({ store }),
      actor: async (ctx) =>
        ctx.principal.kind === 'human'
          ? { id: ctx.principal.id, role }
          : { id: ctx.principal.id, role: 'admin' },
    })
    const tool = (name: string) => tools.find((t) => t.name === name)!
    const human = {
      principal: {
        id: 'p',
        kind: 'human' as const,
        roles: [role === 'member' ? 'member' : 'admin'],
      },
      requestId: 'r',
    }
    const agent = {
      principal: { id: 'agent:1', kind: 'agent' as const, roles: ['agent'] },
      requestId: 'r',
    }
    return { store, tool, human, agent }
  }

  it('an admin sets the company default; a member without a choice then sees it; their own choice wins', async () => {
    const admin = withLanguage('admin')
    expect(admin.tool('members.get_company_language')).toMatchObject({
      auditClass: 'read',
      permission: { roles: ['admin', 'agent'] },
    })
    expect(admin.tool('members.set_company_language')).toMatchObject({
      auditClass: 'mutate',
      permission: { roles: ['admin', 'agent'] },
    })
    expect(
      await admin.tool('members.set_company_language').handler(admin.human, { locale: 'de' }),
    ).toEqual({ locale: 'de', effective: 'de' })
    expect(await admin.store.getCompany()).toBe('de')
    expect(
      admin.tool('members.set_company_language').inputSchema.safeParse({ locale: 'fr' }).success,
    ).toBe(false)

    const member = withLanguage('member')
    await expect(
      member.tool('members.set_company_language').handler(member.human, { locale: 'de' }),
    ).rejects.toThrow(/owner or an admin/)
    await member.store.setCompany('de', 'a')
    expect(await member.tool('members.get_my_language').handler(member.human, {})).toEqual({
      locale: null,
      companyDefault: 'de',
      effective: 'de',
    })
    expect(
      await member.tool('members.set_my_language').handler(member.human, { locale: 'en' }),
    ).toEqual({ locale: 'en', companyDefault: 'de', effective: 'en' })
    expect(
      await member.tool('members.set_my_language').handler(member.human, { locale: null }),
    ).toMatchObject({ effective: 'de' })
    await expect(
      member.tool('members.set_my_language').handler(member.agent, { locale: 'en' }),
    ).rejects.toThrow(/no person/)
  })
})
