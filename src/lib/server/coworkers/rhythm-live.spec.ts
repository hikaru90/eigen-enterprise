import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { coworkersOnPostgres, type Coworker, type CoworkersHarness, type Person } from './events-fixtures'

/**
 * Where a co-worker's rhythm may post (liveRhythmTargets.listFor in hikaru90/ee-mod-coworkers), as a
 * reader sees it through the registry: coworkers.rhythm_list's `targets` for the co-worker, read
 * as the owner, a member, or someone outside the company. On the test database (:5433) with the
 * co-workers and Messages modules from their signed bundles (events-fixtures.ts): the channels and
 * DMs are made with Messages' tools (the archived channel is archived in its table: no tool archives
 * a channel). The shared database holds other runs' public channels too, which a fresh co-worker may
 * post in: the lists are compared on this run's channels (their names carry its tag) and the
 * co-worker's own DMs.
 */

const url = process.env.DATABASE_URL?.trim()

// Every test waits on Messages' NOTIFY and the started turns, while other spec processes share the database: a minute each.
describe.skipIf(!url)('liveRhythmTargets.listFor (coworkers.rhythm_list targets)', { timeout: 60_000 }, () => {
  let h: CoworkersHarness
  let olga: Person
  let bea: Person
  let carl: Person
  let nova: Coworker
  let names: Record<string, string>

  beforeAll(async () => {
    h = await coworkersOnPostgres()
  }, 60_000)
  afterAll(async () => {
    await h?.close()
  })
  beforeEach(async () => {
    olga = await h.person('olga', 'admin', 'Olga Owner')
    bea = await h.person('bea', 'member', 'Bea Member')
    carl = await h.person('carl', 'member', 'Carl Member')
    nova = await h.coworker({ key: 'nova', name: 'Nova', title: 'Ops Analyst', reportsTo: olga.id })
    const general = await h.channel(olga, 'general', { private: false })
    const announcements = await h.channel(olga, 'announcements', { private: false })
    const board = await h.channel(olga, 'board', { private: true })
    const brand = await h.channel(olga, 'brand', { private: true, members: [nova.id] })
    const beaOnly = await h.channel(bea, 'bea-only', { private: true, members: [nova.id] })
    // An archived public channel: nobody posts there any more.
    const old = await h.channel(olga, 'old', { private: false })
    await h.operator`update mod_messages.message_conversations set archived = true where id = ${old}`
    await h.dm(olga, [nova.id])
    await new Promise((r) => setTimeout(r, 10))
    await h.dm(bea, [nova.id, carl.id])
    names = Object.fromEntries(Object.entries({ general, announcements, board, brand, beaOnly, old }).map(([k, id]) => [k, `#${h.channelName(id)}`]))
  })

  /** The targets `reader` gets for Nova: this test's channels and Nova's DMs, in the order listed. */
  const targetsFor = async (reader: Pick<Person, 'id' | 'role'>) => {
    const out = await h.run<{ targets: Array<{ id: string; kind: string; title: string }> }>(reader, 'coworkers.rhythm_list', { user_id: nova.id })
    return out.targets.filter((t) => t.kind === 'dm' || Object.values(names).includes(t.title))
  }

  it('lists where the co-worker may post and the owner may see: channels by name, then DMs newest first', async () => {
    const targets = await targetsFor(olga)
    expect(targets.map((t) => t.title)).toEqual([names.announcements, names.beaOnly, names.brand, names.general, 'Olga Owner'])
  })

  it('a member sees only the conversations they may view', async () => {
    const targets = await targetsFor(carl)
    expect(targets.map((t) => t.title)).toEqual([names.announcements, names.general, 'Bea Member, Carl Member'])
    expect(targets.map((t) => t.title)).not.toContain(names.beaOnly)
  })

  it('someone outside the company sees public channels only', async () => {
    const stranger = { id: `cwev_stranger_${h.tag}`, role: 'member' as const }
    const targets = await targetsFor(stranger)
    expect(targets.map((t) => t.title)).toEqual([names.announcements, names.general])
    expect(targets.every((t) => t.kind === 'channel')).toBe(true)
  })
})
