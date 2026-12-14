import { beforeEach, describe, expect, it } from 'vitest'
import { CoworkerError } from '$lib/coworkers/errors'
import { KernelError } from '$lib/kernel/errors'
import { privacyOff } from '$lib/server/privacy/rule'
import { _orgDeps, actions, load } from './+page.server'
import { _profileDeps, actions as profileActions, load as profileLoad } from './[id]/+page.server'

// Privacy mode has its own specs ($lib/server/privacy); here it is off, as on a company that never switched it on.
_orgDeps.privacy = privacyOff
_profileDeps.privacy = privacyOff

/**
 * Settings → Org chart and a seat's profile (plan/phase-ai-coworkers.md C5):
 * the loads read org.chart + coworkers.list (+ coworkers.get) through the
 * registry as the signed-in person; "Save seat" calls org.set_position with
 * the seat's input, reports-to only from the owner's and admins' form.
 */

type Call = { user: string; tool: string; input: unknown }
let calls: Call[] = []
let role: string | null = 'member'
let embeds: string[] = []

const people = [
  {
    id: 'owner',
    name: 'Olga',
    image: null,
    kind: 'human',
    role: 'owner',
    title: 'CEO',
    accountabilities: [],
    reportsToUserId: null,
    reportsToUserIds: [],
    accountableHuman: null,
    accountableHumans: [],
    enabled: null,
  },
  {
    id: 'me',
    name: 'Ony',
    image: null,
    kind: 'human',
    role: 'member',
    title: null,
    accountabilities: [],
    reportsToUserId: 'owner',
    reportsToUserIds: ['owner'],
    accountableHuman: null,
    accountableHumans: [],
    enabled: null,
  },
  {
    id: 'cw1',
    name: 'Mara',
    image: '/avatars/coworkers/prism.svg',
    kind: 'coworker',
    role: 'member',
    title: 'Marketing Manager',
    accountabilities: ['Pipeline'],
    reportsToUserId: 'owner',
    reportsToUserIds: ['owner', 'me'],
    accountableHuman: { id: 'owner', name: 'Olga', reason: 'chain' },
    accountableHumans: [
      { id: 'owner', name: 'Olga', reason: 'chain' },
      { id: 'me', name: 'Ony', reason: 'chain' },
    ],
    enabled: true,
  },
]
const coworker = {
  id: 'cw1',
  slug: 'mia-mwujrl74',
  image: '/avatars/coworkers/prism.svg',
  lens: 'Reach first.',
  modelId: 'mistralai/mistral-large-4-0',
  modelLabel: 'mistralai/mistral-large-4-0',
  enabled: true,
  dailyCapUsd: 2,
  accountableHuman: { id: 'owner', name: 'Olga', reason: 'chain' },
  accountableHumans: [
    { id: 'owner', name: 'Olga', reason: 'chain' },
    { id: 'me', name: 'Ony', reason: 'chain' },
  ],
}

const run = (async (user: { id: string }, tool: string, input: unknown) => {
  calls.push({ user: user.id, tool, input })
  if (tool === 'org.chart') return { people }
  if (tool === 'coworkers.list') return { coworkers: [coworker] }
  if (tool === 'coworkers.get') return coworker
  if (tool === 'coworkers.notice_seen') return { runId: 'run-1', seen: true }
  return people[1]
}) as typeof _orgDeps.run

beforeEach(() => {
  calls = []
  role = 'member'
  _orgDeps.run = run
  _orgDeps.role = async () => role
  _profileDeps.run = run
  _profileDeps.role = async () => role
  embeds = []
  _profileDeps.embed = (async (_event: unknown, name: string) => {
    embeds.push(name)
    return { embed: name } as never
  }) as typeof _profileDeps.embed
})

const locals = { user: { id: 'me' } }
const ev = (form: Record<string, string>) =>
  ({ parent: async () => ({}), locals, request: new Request('http://x/settings/org', { method: 'POST', body: new URLSearchParams(form) }) }) as never

describe('org chart load', () => {
  it('reads org.chart and coworkers.list as the person; each co-worker carries its model', async () => {
    const data = (await load({ parent: async () => ({}),  locals } as never)) as { people: { id: string; modelLabel: string | null }[]; me: unknown }
    expect(calls.map((c) => [c.user, c.tool])).toEqual([
      ['me', 'org.chart'],
      ['me', 'coworkers.list'],
    ])
    expect(data.people.map((p) => [p.id, p.modelLabel])).toEqual([
      ['owner', null],
      ['me', null],
      ['cw1', 'mistralai/mistral-large-4-0'],
    ])
    expect(data.me).toEqual({ id: 'me', canManage: false })
  })

  it('the owner and admins may manage every seat', async () => {
    role = 'admin'
    expect(((await load({ parent: async () => ({}),  locals } as never)) as { me: unknown }).me).toEqual({ id: 'me', canManage: true })
  })

  it('sends a signed-out visitor to sign in', async () => {
    await expect(load({ parent: async () => ({}),  locals: { user: null } } as never)).rejects.toMatchObject({ status: 302 })
  })
})

describe('setPosition', () => {
  it("a member's own seat → org.set_position with title and accountabilities only (their form sends no reports-to)", async () => {
    const out = await actions.setPosition(ev({ user_id: 'me', title: ' Designer ', accountabilities: 'Look\n\nFeel' }))
    expect(calls).toEqual([{ user: 'me', tool: 'org.set_position', input: { user_id: 'me', title: 'Designer', accountabilities: ['Look', 'Feel'] } }])
    expect(out).toEqual({ action: 'setPosition', ok: true, userId: 'me' })
  })

  it('an empty title clears it; reports-to "" is nobody', async () => {
    await actions.setPosition(ev({ user_id: 'cw1', title: '', accountabilities: '', reports_to_user_id: '' }))
    expect(calls[0]!.input).toEqual({ user_id: 'cw1', title: null, accountabilities: [], reports_to_user_id: null })
  })

  it('setPosition forwards reports_to_user_ids when reports_to_sent is posted (multi-manager or cleared)', async () => {
    const multi = new URLSearchParams([
      ['user_id', 'cw1'],
      ['title', 'Marketing Manager'],
      ['accountabilities', 'Pipeline'],
      ['reports_to_sent', '1'],
      ['reports_to_user_ids', 'owner'],
      ['reports_to_user_ids', 'me'],
    ])
    await actions.setPosition({ parent: async () => ({}), locals, request: new Request('http://x/settings/org', { method: 'POST', body: multi }) } as never)
    expect(calls[0]!.input).toEqual({
      user_id: 'cw1',
      title: 'Marketing Manager',
      accountabilities: ['Pipeline'],
      reports_to_user_ids: ['owner', 'me'],
    })

    const cleared = new URLSearchParams([
      ['user_id', 'cw1'],
      ['title', 'Marketing Manager'],
      ['accountabilities', 'Pipeline'],
      ['reports_to_sent', '1'],
    ])
    await actions.setPosition({ parent: async () => ({}), locals, request: new Request('http://x/settings/org', { method: 'POST', body: cleared }) } as never)
    expect(calls[1]!.input).toEqual({
      user_id: 'cw1',
      title: 'Marketing Manager',
      accountabilities: ['Pipeline'],
      reports_to_user_ids: [],
    })
  })

  it('a change waiting for approval says so', async () => {
    _orgDeps.run = (async () => {
      throw new KernelError('approval_required', 'tool org.set_position requires approval', { approvalId: 'a1', tool: 'org.set_position' })
    }) as typeof _orgDeps.run
    expect(await actions.setPosition(ev({ user_id: 'me', title: 'x', accountabilities: '' }))).toEqual({ action: 'setPosition', waiting: true, userId: 'me' })
  })

  it("someone else's seat refused by the service comes back as a 403 with its sentence", async () => {
    _orgDeps.run = (async () => {
      throw new CoworkerError('forbidden', 'You can only change your own title and accountabilities.')
    }) as typeof _orgDeps.run
    const out = (await actions.setPosition(ev({ user_id: 'owner', title: 'x', accountabilities: '' }))) as { status: number; data: Record<string, unknown> }
    expect(out.status).toBe(403)
    expect(out.data).toMatchObject({ action: 'setPosition', userId: 'owner', error: 'You can only change your own title and accountabilities.' })
  })
})

describe('profile load', () => {
  it("a co-worker's profile: its seat, manager, and role card from coworkers.get", async () => {
    const data = (await profileLoad({ parent: async () => ({}), locals, params: { id: 'cw1' } } as never)) as Record<string, unknown>
    expect(calls.map((c) => c.tool)).toEqual(['org.chart', 'coworkers.list', 'coworkers.get'])
    expect(calls[2]!.input).toEqual({ user_id: 'cw1' })
    // C6/C7: its run log and "Would pick up" are co-workers' embed.
    expect(embeds).toEqual(['coworkers.seat-runs'])
    expect(data.seatRuns).toEqual({ embed: 'coworkers.seat-runs' })
    expect(data.manager).toEqual({ id: 'owner', name: 'Olga' })
    expect(data.managers).toEqual([
      { id: 'owner', name: 'Olga' },
      { id: 'me', name: 'Ony' },
    ])
    expect(data.coworker).toEqual({
      handle: 'mia-mwujrl74',
      lens: 'Reach first.',
      modelLabel: 'mistralai/mistral-large-4-0',
      enabled: true,
      dailyCapUsd: 2,
      accountableHuman: { id: 'owner', name: 'Olga', reason: 'chain' },
      accountableHumans: [
        { id: 'owner', name: 'Olga', reason: 'chain' },
        { id: 'me', name: 'Ony', reason: 'chain' },
      ],
    })
  })

  it("a person's profile has no co-worker card and lists their direct reports (including secondary reports)", async () => {
    const data = (await profileLoad({ parent: async () => ({}), locals, params: { id: 'owner' } } as never)) as Record<string, unknown>
    expect(calls.map((c) => c.tool)).not.toContain('coworkers.get')
    expect(embeds).toEqual([])
    expect(data.coworker).toBeNull()
    expect(data.seatRuns).toBeNull()
    expect(data.reports).toEqual([
      { id: 'me', name: 'Ony', kind: 'human' },
      { id: 'cw1', name: 'Mara', kind: 'coworker' },
    ])
    const secondary = (await profileLoad({ parent: async () => ({}), locals, params: { id: 'me' } } as never)) as Record<string, unknown>
    expect(secondary.reports).toEqual([{ id: 'cw1', name: 'Mara', kind: 'coworker' }])
  })

  it('"Got it" on a co-worker row in Needs you → coworkers.notice_seen as the person (C6)', async () => {
    const out = await profileActions.noticeSeen({
      locals,
      request: new Request('http://x/settings/org/cw1', { method: 'POST', body: new URLSearchParams({ run_id: 'run-1' }) }),
    } as never)
    expect(calls).toEqual([expect.objectContaining({ tool: 'coworkers.notice_seen', input: { run_id: 'run-1' } })])
    expect(out).toEqual({ action: 'noticeSeen', ok: true })
  })

  it('answers 404 for someone not in the chart', async () => {
    await expect(profileLoad({ parent: async () => ({}), locals, params: { id: 'nobody' } } as never)).rejects.toMatchObject({ status: 404 })
  })
})
