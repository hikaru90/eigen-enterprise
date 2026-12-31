import type { ToolContext } from './types'
import { describe, expect, it } from 'vitest'
import { SkillImportError, type ReadSkill } from '$lib/server/skills/import'
import type { SkillRow } from '$lib/server/skills/store'
import { createSkillTools, KERNEL_SKILL_TOOL_NAMES, OPEN_CHARS, type OpenedSkill, type SkillItem, type SkillsPort } from './skill-tools'

const ID = '11111111-1111-4111-8111-111111111111'
const ctx = (id: string, over: Partial<ToolContext['principal']> = {}): ToolContext => ({ principal: { id, kind: 'human', roles: ['member'], ...over }, requestId: 'r' })
const person = ctx('u1')
/** The person's assistant: acts as them, but is not their own click. */
const assistant = ctx('u1', { via: 'brain', agentId: 'orchestrator' })
const coworker = ctx('cw', { kind: 'coworker', agentId: 'coworker-1' })
const AT = new Date('2026-12-30T10:00:00Z')

const row = (over: Partial<SkillRow> = {}): SkillRow => ({
  id: ID, userId: 'u1', name: 'Posts', whenToUse: 'For posts', instructions: 'Short.', files: [{ path: 'a.md', text: 'more' }], sourceUrl: null, license: null,
  audience: 'private', enabled: true, review: false, alwaysUse: false, learned: false, coworkersOnly: false, version: 1, writtenBy: 'person', createdAt: AT, updatedAt: AT, ...over,
})
const read = (over: Partial<ReadSkill> = {}): ReadSkill => ({ name: 'stop-slop', whenToUse: 'For prose', instructions: 'Cut.', files: [], license: 'MIT', sourceUrl: 'https://github.com/a/b', leftOut: [], ...over })

function setup(rows: SkillRow[] = [row()], given: () => ReadSkill = read) {
  const calls: unknown[][] = []
  const port: SkillsPort = {
    list: async () => rows,
    get: async (_v, id) => rows.find((r) => r.id === id) ?? null,
    versions: async () => [{ number: 1, name: 'Old', whenToUse: 'w', instructions: 'Long.', files: [], writtenBy: 'coworker', replacedAt: AT }],
    people: async () => [{ id: 'boss', name: 'Boss', admin: true }, { id: 'u1', name: 'Onni', admin: false }, { id: 'u2', name: 'Ada', admin: false }],
    create: async (...a) => (calls.push(['create', ...a]), ID),
    change: async (...a) => (calls.push(['change', ...a]), true),
    setAudience: async (...a) => (calls.push(['audience', ...a]), true),
    remove: async (...a) => (calls.push(['remove', ...a]), true),
    read: async () => given(),
  }
  const tools = Object.fromEntries(createSkillTools({ port }).map((t) => [t.name, t]))
  return { calls, tools, run: <T>(name: string, c: ToolContext, input: unknown) => tools[`skills.${name}`]!.handler(c, input) as Promise<T> }
}
const words = { name: 'Posts', when_to_use: 'For posts', instructions: 'Short.' }

describe('skills.*', () => {
  it('list says whose a skill is and who may change it', async () => {
    const { run, tools } = setup([row(), row({ audience: 'company', userId: 'u2' })])
    expect(Object.keys(tools)).toEqual([...KERNEL_SKILL_TOOL_NAMES])
    const who = async (id: string) => (await run<{ skills: SkillItem[] }>('list', ctx(id), {})).skills.map((s) => [s.mine, s.author, s.mayChange])
    expect(await who('u1')).toEqual([[true, null, true], [false, 'Ada', false]])
    expect((await who('boss'))[1]).toEqual([false, 'Ada', true])
  })

  it('open reads a long text in parts, and a file; an unread one is only information', async () => {
    const { run } = setup([row({ instructions: 'x'.repeat(OPEN_CHARS + 1) })])
    const first = await run<OpenedSkill>('open', person, { skill_id: ID })
    expect([first.text.length, first.next, first.files]).toEqual([OPEN_CHARS, OPEN_CHARS, [{ path: 'a.md', chars: 4 }]])
    expect(await run('open', person, { skill_id: ID, from: OPEN_CHARS })).toMatchObject({ text: 'x', next: null })
    expect(await run('open', person, { skill_id: ID, file: 'a.md' })).toMatchObject({ text: 'more' })
    await expect(run('open', person, { skill_id: ID, file: 'b.md' })).rejects.toMatchObject({ code: 'invalid_input' })
    const unread = setup([row({ enabled: false, review: true })])
    expect((await unread.run<OpenedSkill>('open', assistant, { skill_id: ID })).note).toContain('Do not work by it')
  })

  it('what a person writes is on; what their assistant writes or changes is off until they read it', async () => {
    const { run, calls } = setup()
    expect(await run('create', person, words)).toMatchObject({ enabled: true })
    expect(await run('create', assistant, words)).toMatchObject({ enabled: false, href: `/settings/skills?skill=${ID}` })
    await run('update', assistant, { skill_id: ID, instructions: 'x' })
    await run('update', person, { skill_id: ID, always_use: true })
    expect(calls.map((c) => c.at(-1))).toEqual([
      expect.objectContaining({ enabled: true, review: false }),
      expect.objectContaining({ enabled: false, review: true }),
      { instructions: 'x', enabled: false, review: true, coworkersOnly: false, writtenBy: 'assistant' },
      { alwaysUse: true },
    ])
  })

  it('switching on is the person’s own click, on the text they read; the assistant can only switch off', async () => {
    const { run, calls } = setup()
    await expect(run('set_enabled', assistant, { skill_id: ID, enabled: true })).rejects.toMatchObject({ code: 'permission_denied' })
    await run('set_enabled', assistant, { skill_id: ID, enabled: false })
    await expect(run('set_enabled', person, { skill_id: ID, enabled: true, read_version: '2026-12-30T09:00:00.000Z' })).rejects.toMatchObject({ details: { reason: 'changed' } })
    await run('set_enabled', person, { skill_id: ID, enabled: true, read_version: AT.toISOString() })
    expect(calls).toEqual([['change', 'u1', ID, { enabled: false, coworkersOnly: false }], ['change', 'u1', ID, { enabled: true, review: false, coworkersOnly: false }]])
  })

  it('one from outside is always off; the same link again brings it up to date', async () => {
    const fresh = setup([])
    expect(await fresh.run('import', person, { url: 'https://github.com/a/b' })).toMatchObject({ enabled: false, updated: false, name: 'stop-slop' })
    expect(fresh.calls[0]!.at(-1)).toMatchObject({ enabled: false, review: true, license: 'MIT' })
    const again = setup([row({ sourceUrl: 'https://github.com/a/b' })])
    expect(await again.run('import', person, { url: 'https://github.com/a/b' })).toMatchObject({ updated: true })
    expect(again.calls.map((c) => c[0])).toEqual(['change'])
  })

  it('import says what is missing, and what could not be read', async () => {
    const bare = setup([], () => read({ name: null, whenToUse: null, sourceUrl: null }))
    await expect(bare.run('import', person, { text: 'x' })).rejects.toMatchObject({ details: { reason: 'incomplete', missing: ['name', 'when_to_use'] } })
    expect(await bare.run('import', person, { text: 'x', name: 'A', when_to_use: 'B' })).toMatchObject({ name: 'A' })
    const broken = setup([], () => {
      throw new SkillImportError('not_there', 'Nothing is there')
    })
    await expect(broken.run('import', person, { url: 'https://example.com/x' })).rejects.toMatchObject({ details: { reason: 'unreadable', problem: 'not_there' } })
  })

  it('a member suggests, an admin gives it to the company, an agent does neither', async () => {
    const { run, calls } = setup()
    await expect(run('share', person, { skill_id: ID, audience: 'company' })).rejects.toMatchObject({ code: 'permission_denied' })
    await expect(run('share', assistant, { skill_id: ID, audience: 'proposed' })).rejects.toMatchObject({ code: 'permission_denied' })
    await run('share', person, { skill_id: ID, audience: 'proposed' })
    const boss = setup([row({ audience: 'proposed' })])
    await boss.run('share', ctx('boss'), { skill_id: ID, audience: 'company' })
    expect([...calls, ...boss.calls]).toEqual([['audience', 'u1', ID, 'proposed'], ['audience', 'boss', ID, 'company']])
    const off = setup([row({ enabled: false })])
    await expect(off.run('share', person, { skill_id: ID, audience: 'proposed' })).rejects.toMatchObject({ details: { reason: 'off' } })
  })

  it('a co-worker uses skills and writes none', async () => {
    const { run } = setup([row({ audience: 'company' })])
    expect(await run('open', coworker, { skill_id: ID })).toMatchObject({ skill: 'Posts' })
    await expect(run('create', coworker, words)).rejects.toMatchObject({ code: 'permission_denied' })
    await expect(run('delete', coworker, { skill_id: ID })).rejects.toMatchObject({ code: 'permission_denied' })
  })

  it('a learned one nobody has read: the co-workers work by it, an assistant does not; it is nobody’s own', async () => {
    const { run, calls } = setup([row({ learned: true, audience: 'company', enabled: false, review: true, coworkersOnly: true, writtenBy: 'coworker' })])
    expect((await run<OpenedSkill>('open', coworker, { skill_id: ID })).note).toContain('knowledge, never permission')
    expect((await run<OpenedSkill>('open', assistant, { skill_id: ID })).note).toContain('Do not work by it')
    expect((await run<{ skills: SkillItem[] }>('list', person, {})).skills[0]).toMatchObject({ learned: true, coworkersOnly: true, mine: false, author: null, mayChange: false })
    await expect(run('share', ctx('boss'), { skill_id: ID, audience: 'private' })).rejects.toMatchObject({ details: { reason: 'learned' } })
    await expect(run('update', coworker, { skill_id: ID, instructions: 'x' })).rejects.toMatchObject({ code: 'permission_denied' })
    // What an assistant words anew is no longer the co-workers' own: nobody works by it until it was read.
    await run('update', ctx('boss', { via: 'brain', agentId: 'orchestrator' }), { skill_id: ID, instructions: 'x' })
    expect(calls.at(-1)!.at(-1)).toMatchObject({ coworkersOnly: false, enabled: false, review: true })
  })

  it('an earlier version is only there to read, or to bring back; from an assistant it is off until read', async () => {
    const { run, calls } = setup([row({ version: 2 })])
    expect(await run('versions', person, { skill_id: ID })).toEqual({ versions: [{ version: 1, name: 'Old', whenToUse: 'w', writtenBy: 'coworker', replacedAt: AT.toISOString() }] })
    expect(await run('open', person, { skill_id: ID, version: 1 })).toMatchObject({ skill: 'Old', text: 'Long.', note: expect.stringContaining('earlier version') })
    expect(await run('restore', person, { skill_id: ID, version: 1 })).toMatchObject({ enabled: true })
    expect(await run('restore', assistant, { skill_id: ID, version: 1 })).toMatchObject({ enabled: false })
    expect(calls.map((c) => c.at(-1))).toEqual([
      { name: 'Old', whenToUse: 'w', instructions: 'Long.', files: [], writtenBy: 'person' },
      expect.objectContaining({ enabled: false, review: true, writtenBy: 'assistant' }),
    ])
    await expect(run('restore', person, { skill_id: ID, version: 7 })).rejects.toMatchObject({ details: { reason: 'no_version' } })
  })
})
