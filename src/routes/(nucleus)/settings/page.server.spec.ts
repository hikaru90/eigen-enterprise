import { describe, expect, it, vi } from 'vitest'
import { actions, load } from './+page.server'

vi.mock('$lib/server/auth', () => ({
  auth: { api: { changeEmail: vi.fn() } },
}))
vi.mock('$lib/server/push/subscription', () => ({
  listPushDevicesForUser: vi.fn(async (userId: string) => [
    {
      id: 'd1',
      endpointHash: 'h',
      service: 'web.push.apple.com',
      userAgent: `ua of ${userId}`,
      since: '2026-11-01T08:00:00.000Z',
      lastSeen: '2026-11-20T08:00:00.000Z',
    },
  ]),
}))
vi.mock('$lib/server/profile/service', () => ({
  getProfile: vi.fn(async () => ({
    firstName: 'Ada',
    lastName: 'Lovelace',
    name: 'Ada Lovelace',
    email: 'a@b.c',
    image: '/api/people/avatar/' + 'a'.repeat(64),
    avatarSha256: 'a'.repeat(64),
    complete: true,
  })),
}))

// Wish 1fa4af6f: the Account section also reads the person's own language (members.get_my_language's service).
vi.mock('$lib/server/members', () => ({ humanActor: async (id: string) => ({ id, role: 'member' }) }))
vi.mock('$lib/server/members/language-db', () => ({ dbLanguageStore: {} }))
vi.mock('$lib/server/members/language', () => ({
  readMyLanguage: async () => ({ locale: null, companyDefault: null, effective: 'en' }),
  setMyLanguage: vi.fn(),
}))

// The interaction ledger's section (plan/phase-crm.md §3.1): read and changed through its registry tools as the person.
const ledger = vi.hoisted(() => ({
  included: true,
  role: 'member' as 'member' | 'admin',
  calls: [] as Array<{ tool: string; input: unknown }>,
}))
vi.mock('$lib/server/auth/user-role', () => ({ getUserRole: async () => ledger.role }))
vi.mock('$lib/server/org/person-run', () => ({
  personRun: async (_user: { id: string }, tool: string, input: unknown) => {
    ledger.calls.push({ tool, input })
    if (tool === 'interactions.get_my_participation') return { participation: { included: ledger.included } }
    if (tool === 'interactions.backfill_status') return { runs: [{ status: 'done', counts: { email: { mail: 12 } }, error: null }] }
    if (tool === 'interactions.set_my_participation') {
      ledger.included = (input as { included: boolean }).included
      return { participation: { included: ledger.included }, removed: ledger.included ? 0 : 3, backfillRunId: null }
    }
    if (tool === 'interactions.backfill') {
      if (ledger.role !== 'admin') {
        const { KernelError } = await import('$lib/kernel/errors')
        throw new KernelError('permission_denied', 'principal u1 is not permitted to execute interactions.backfill')
      }
      return { run: { id: 'run-1', status: 'pending' } }
    }
    throw new Error(`unexpected tool ${tool}`)
  },
}))

const backup = vi.hoisted(() => ({ deps: null as unknown, sent: [] as Array<{ to: string }> }))
vi.mock('$lib/server/auth/backup-email-live', async () => {
  const { memoryBackupEmailStore } = await import('$lib/server/auth/backup-email')
  const store = memoryBackupEmailStore()
  return {
    backupEmailDeps: async () => ({
      store,
      primaryEmailOf: async () => 'a@b.c',
      userIdByEmail: async () => 'u1',
      send: async (mail: { to: string }) => void backup.sent.push(mail),
      newCode: () => '424242',
    }),
  }
})

describe('/settings — backup email (Contribute 979cad5c)', () => {
  const post = (fields: Record<string, string>) =>
    ({ parent: async () => ({}), locals: { user: { id: 'u1', email: 'a@b.c' } }, request: new Request('http://localhost/settings', { method: 'POST', body: new URLSearchParams(fields) }) }) as never

  it('adds an address (a code is mailed to it), confirms it, shows it and removes it', async () => {
    expect(await actions.backupSet(post({ email: 'ada@private.test' }))).toEqual({
      backupAction: 'set',
      backup: { email: 'ada@private.test', verified: false },
    })
    expect(backup.sent.map((s) => s.to)).toEqual(['ada@private.test'])
    expect(await actions.backupVerify(post({ code: '111111' }))).toMatchObject({
      status: 400,
      data: { backupAction: 'verify', backupError: expect.stringMatching(/not right/) },
    })
    expect(await actions.backupVerify(post({ code: '424242' }))).toEqual({
      backupAction: 'verify',
      backup: { email: 'ada@private.test', verified: true },
    })
    expect((await load({ parent: async () => ({}),  locals: { user: { id: 'u1', email: 'a@b.c' } } } as never)).backup).toEqual({
      email: 'ada@private.test',
      verified: true,
    })
    expect(await actions.backupRemove(post({}))).toEqual({ backupAction: 'remove', backup: null })
  })

  it('refuses signed-out posts', async () => {
    const out = await actions.backupSet({ parent: async () => ({}), locals: { user: null }, request: new Request('http://x', { method: 'POST', body: new URLSearchParams({ email: 'x@y.z' }) }) } as never)
    expect(out).toMatchObject({ status: 401 })
  })
})

describe('/settings — the Account section', () => {
  it('redirects unauthenticated load', async () => {
    await expect(load({ parent: async () => ({}),  locals: { user: null } } as never)).rejects.toMatchObject({ status: 302 })
  })

  it('loads the account, its profile and the person’s notification devices — nothing else (the other sections are their own pages)', async () => {
    const result = await load({ parent: async () => ({}),  locals: { user: { id: 'u1', email: 'a@b.c' } } } as never)
    expect(result).toEqual({
      language: { locale: null, companyDefault: null, effective: 'en' },
      interactions: { included: true, admin: null },
      user: { id: 'u1', email: 'a@b.c' },
      profile: {
        firstName: 'Ada',
        lastName: 'Lovelace',
        name: 'Ada Lovelace',
        email: 'a@b.c',
        image: '/api/people/avatar/' + 'a'.repeat(64),
        complete: true,
      },
      pushDevices: [
        {
          id: 'd1',
          endpointHash: 'h',
          service: 'web.push.apple.com',
          userAgent: 'ua of u1',
          since: '2026-11-01T08:00:00.000Z',
          lastSeen: '2026-11-20T08:00:00.000Z',
        },
      ],
      backup: null,
    })
  })

  it('exposes the email action and the backup-email steps — sign-in is passwordless, the password form is gone', () => {
    expect(Object.keys(actions)).toEqual([
      'setLanguage',
      'changeEmail',
      'backupSet',
      'backupVerify',
      'backupRemove',
      'setInteractions',
      'interactionsBackfill',
    ])
  })

  it('returns 401 for unauthenticated account actions', async () => {
    const request = new Request('http://localhost/settings', {
      method: 'POST',
      body: new URLSearchParams({ newEmail: 'x@y.z' }),
    })
    const noUserEvent = { parent: async () => ({}), locals: { user: null }, request } as never
    expect(await actions.changeEmail(noUserEvent)).toMatchObject({ status: 401 })
  })

  it('changes the email through better-auth', async () => {
    const { auth } = await import('$lib/server/auth')
    const request = new Request('http://localhost/settings', {
      method: 'POST',
      body: new URLSearchParams({ newEmail: 'new@example.com' }),
    })
    const result = await actions.changeEmail({
      locals: { user: { id: 'u1' } },
      request,
    } as never)
    expect(vi.mocked(auth.api.changeEmail)).toHaveBeenCalledWith(
      expect.objectContaining({ body: { newEmail: 'new@example.com' } }),
    )
    expect(result).toMatchObject({ emailMessage: expect.stringContaining('email was updated') })
  })
})

describe('/settings — who you were in touch with (the interaction ledger)', () => {
  const post = (fields: Record<string, string>, user: { id: string } | null = { id: 'u1' }) =>
    ({ locals: { user }, request: new Request('http://localhost/settings', { method: 'POST', body: new URLSearchParams(fields) }) }) as never
  const page = () => load({ parent: async () => ({}), locals: { user: { id: 'u1', email: 'a@b.c' } } } as never)

  it('a member keeps their own mailbox out and lets it in again, through interactions.set_my_participation', async () => {
    ledger.role = 'member'
    ledger.included = true
    ledger.calls = []
    expect(await actions.setInteractions(post({ included: 'false' }))).toEqual({ interactionsAction: 'participation', included: false, removed: 3 })
    expect((await page()).interactions).toEqual({ included: false, admin: null })
    expect(await actions.setInteractions(post({ included: 'true' }))).toEqual({ interactionsAction: 'participation', included: true, removed: 0 })
    expect(ledger.calls.filter((c) => c.tool === 'interactions.set_my_participation').map((c) => c.input)).toEqual([{ included: false }, { included: true }])
  })

  it('refuses a missing choice and a signed-out click', async () => {
    expect(await actions.setInteractions(post({}))).toMatchObject({ status: 400, data: { interactionsAction: 'participation' } })
    expect(await actions.setInteractions(post({ included: 'false' }, null))).toMatchObject({ status: 401, data: { interactionsAction: 'participation' } })
  })

  it('shows owner and admins the last backfill run and lets them start one; a member is refused by the tool', async () => {
    ledger.role = 'admin'
    ledger.included = true
    expect((await page()).interactions).toEqual({
      included: true,
      admin: { lastRun: { status: 'done', counts: { email: { mail: 12 } }, error: null } },
    })
    expect(await actions.interactionsBackfill(post({}))).toEqual({ interactionsAction: 'backfill', started: true })
    ledger.role = 'member'
    expect(await actions.interactionsBackfill(post({}))).toMatchObject({ status: 502, data: { interactionsAction: 'backfill' } })
  })
})
