import type { RecapDeps, RecapMember } from './types'
import { beforeAll, describe, expect, it } from 'vitest'
import type { ToolContext, ToolDescriptor } from '../../contracts/sdk/official'
import { bindTestHost } from '../../contracts/sdk/official/test-kernel'
import { InMemoryRecapStore } from './memory-store'
import { createRecapTools } from './tools'

const ANNA: RecapMember = { id: 'u-anna', name: 'Anna', roles: ['member'] }
const BEN: RecapMember = { id: 'u-ben', name: 'Ben', roles: ['admin', 'member'] }
const as = (m: RecapMember): ToolContext => ({ principal: { id: m.id, kind: 'human', roles: m.roles }, requestId: 'r' })
const AGENT: ToolContext = { principal: { id: 'agent-1', kind: 'agent', roles: ['agent'] }, requestId: 'r' }

function fixture(memberZone: string | null = null) {
  const store = new InMemoryRecapStore()
  const pushes: string[] = []
  const d: RecapDeps = {
    now: () => new Date('2026-12-03T05:00:00Z'), // 06:00 in Berlin: before the morning
    store,
    members: async () => [ANNA, BEN],
    memberTimeZone: async (id) => (id === ANNA.id ? memberZone : null),
    locale: async () => 'en',
    active: async (id) => id === 'messages',
    read: async <T,>(): Promise<T> => ({ conversations: [{ id: 'c1', title: '#general', unread: 1 }] }) as T,
    write: async () => 'You have 1 unread message in #general.',
    push: async (memberId) => {
      pushes.push(memberId)
      return 'sent'
    },
    emit: async () => {},
  }
  const tools = createRecapTools(async () => d)
  const tool = (name: string) => tools.find((t) => t.name === name) as ToolDescriptor
  return { store, pushes, tools, run: (name: string, ctx: ToolContext, input: unknown = {}) => tool(name).handler(ctx, input) }
}

describe('recap tools', () => {
  beforeAll(bindTestHost)

  it('are exactly recap.settings_get, recap.settings_set, recap.run_now and recap.latest, for members and admins', () => {
    const { tools } = fixture()
    expect(tools.map((t) => t.name)).toEqual(['recap.settings_get', 'recap.settings_set', 'recap.run_now', 'recap.latest'])
    expect(tools.map((t) => t.permission.roles)).toEqual([
      ['admin', 'member'],
      ['admin', 'member'],
      ['owner', 'admin', 'member'],
      ['admin', 'member'],
    ])
  })

  it('latest: no recap yet says so, with when the next one comes (08:00 their time, today before the morning)', async () => {
    const f = fixture('Europe/Berlin')
    expect(await f.run('recap.latest', as(ANNA))).toEqual({
      enabled: true,
      timeZone: 'Europe/Berlin',
      latest: null,
      nextAt: '2026-12-03T07:00:00.000Z',
    })
  })

  it('latest: after a recap was made, its text and day; the next one is tomorrow morning', async () => {
    const f = fixture('Europe/Berlin')
    await f.run('recap.run_now', as(ANNA))
    expect(await f.run('recap.latest', as(ANNA))).toMatchObject({
      latest: { day: '2026-12-03', text: 'You have 1 unread message in #general.' },
      nextAt: '2026-12-04T07:00:00.000Z',
    })
    // Ben's is his own: Anna's recap is not his.
    expect(await f.run('recap.latest', as(BEN))).toMatchObject({ latest: null, timeZone: null, nextAt: null })
  })

  it('latest: switched off, no next one', async () => {
    const f = fixture('Europe/Berlin')
    await f.run('recap.settings_set', as(ANNA), { enabled: false })
    expect(await f.run('recap.latest', as(ANNA))).toMatchObject({ enabled: false, nextAt: null })
  })

  it('latest: only a person has a recap', async () => {
    const f = fixture('Europe/Berlin')
    await expect(f.run('recap.latest', AGENT)).rejects.toThrow(/person/)
  })

  it('settings_get: on by default, the zone it is sent in and where that comes from', async () => {
    const f = fixture('Europe/Berlin')
    expect(await f.run('recap.settings_get', as(ANNA))).toEqual({
      enabled: true,
      sendsFrom: '08:00',
      timeZone: 'Europe/Berlin',
      timeZoneFrom: 'you',
      companyTimeZone: null,
      canSetCompanyTimeZone: false,
      last: null,
    })
  })

  it('settings_get: no time zone of their own and none for the company says so (null), never a guessed one', async () => {
    const f = fixture(null)
    expect(await f.run('recap.settings_get', as(BEN))).toMatchObject({ timeZone: null, timeZoneFrom: null, canSetCompanyTimeZone: true })
  })

  it('settings_set: a member switches their own recap off and on', async () => {
    const f = fixture('Europe/Berlin')
    expect(await f.run('recap.settings_set', as(ANNA), { enabled: false })).toMatchObject({ enabled: false })
    expect(await f.run('recap.settings_get', as(ANNA))).toMatchObject({ enabled: false })
    expect(await f.run('recap.settings_get', as(BEN))).toMatchObject({ enabled: true })
    expect(await f.run('recap.settings_set', as(ANNA), { enabled: true })).toMatchObject({ enabled: true })
  })

  it('settings_set: the company time zone is an admin’s, an IANA zone, and used for members without their own', async () => {
    const f = fixture(null)
    await expect(f.run('recap.settings_set', as(ANNA), { companyTimeZone: 'Europe/Berlin' })).rejects.toMatchObject({ code: 'permission_denied', message: expect.stringMatching(/owner or an admin/) })
    await expect(f.run('recap.settings_set', as(BEN), { companyTimeZone: 'Mars/Olympus' })).rejects.toMatchObject({ code: 'invalid_input', message: expect.stringMatching(/time zone/) })
    await f.run('recap.settings_set', as(BEN), { companyTimeZone: 'Europe/Berlin' })
    expect(await f.run('recap.settings_get', as(ANNA))).toMatchObject({
      timeZone: 'Europe/Berlin',
      timeZoneFrom: 'company',
      companyTimeZone: 'Europe/Berlin',
    })
  })

  it('settings_set: something to set is required', async () => {
    const f = fixture()
    await expect(f.run('recap.settings_set', as(ANNA), {})).rejects.toThrow()
  })

  it('run_now: the caller’s own recap now (not waiting for the morning), once per day; settings_get shows it', async () => {
    const f = fixture('Europe/Berlin')
    expect(await f.run('recap.run_now', as(ANNA))).toEqual({
      status: 'sent',
      day: '2026-12-03',
      text: 'You have 1 unread message in #general.',
      push: 'sent',
    })
    expect(await f.run('recap.run_now', as(ANNA))).toEqual({ status: 'already', day: '2026-12-03' })
    expect(f.pushes).toEqual(['u-anna'])
    expect(await f.run('recap.settings_get', as(ANNA))).toMatchObject({ last: { day: '2026-12-03', status: 'sent', error: null } })
  })

  it('belong to a person: an agent principal is refused', async () => {
    const f = fixture()
    await expect(f.run('recap.settings_get', AGENT)).rejects.toThrow(/person/)
  })
})
