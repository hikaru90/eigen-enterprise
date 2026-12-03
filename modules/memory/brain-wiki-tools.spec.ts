import { describe, expect, it, vi } from 'vitest'
import type { ToolContext } from '$lib/kernel/types'
import { createBrainWikiTools, type BrainWikiToolDeps } from './brain-wiki-tools'
import { BRAIN_WIKI_TOOL_NAMES, memoryManifest } from './manifest'

/** brain.wiki_* (plan/phase-brain-wiki.md W3, §4.5): member reads, admin rebuild and schema; Memory's brain namespace. */
describe('brain wiki tools', () => {
  const ctx = { principal: { id: 'u_admin', kind: 'human', roles: ['admin'] }, requestId: 'r' } as unknown as ToolContext
  const deps: BrainWikiToolDeps = {
    index: vi.fn(async () => ({ groups: [], markdown: '## project\n- [[project/x]] · X — x', pages: 1 })),
    read: vi.fn(async (slugs: readonly string[]) => slugs.map((slug) => ({ slug, kind: 'project' as const, title: 'X', indexLine: 'x', body: '# X\n', version: 1, entityKey: null, sourceCount: 1, updatedAt: new Date(0) }))),
    log: vi.fn(async () => []),
    history: vi.fn(async (slug: string) => (slug === 'project/x' ? [] : null)),
    rebuild: vi.fn(async () => ({ removedPages: 3, requeuedItems: 9 })),
    schemaGet: vi.fn(async () => ({ version: 1, body: '# conventions', setBy: null })),
    schemaSet: vi.fn(async () => 2),
    correct: vi.fn(async (i: { slug: string }) => {
      if (i.slug === 'nope') throw Object.assign(new Error('No wiki page "nope".'), { name: 'WikiCorrectionError' })
      return { slug: i.slug, correctionId: 'c1' }
    }),
    revert: vi.fn(async (slug: string, version: number) => ({ slug, version: version + 10 })),
    writerOf: vi.fn(async (c: ToolContext) => ({ kind: 'assistant' as const, userId: c.principal.id })),
  }
  const tools = createBrainWikiTools(deps)
  const byName = new Map(tools.map((t) => [t.name, t]))

  it('declares exactly the manifest’s wiki tools: reads for members, rebuild and schema for admins', () => {
    expect(tools.map((t) => t.name)).toEqual([...BRAIN_WIKI_TOOL_NAMES])
    for (const name of BRAIN_WIKI_TOOL_NAMES) expect(memoryManifest.tools).toContain(name)
    for (const name of ['brain.wiki_index', 'brain.wiki_read', 'brain.wiki_log', 'brain.wiki_history']) {
      expect(byName.get(name)!.permission.roles).toEqual(['admin', 'member', 'agent'])
      expect(byName.get(name)!.auditClass).toBe('read')
    }
    expect(byName.get('brain.wiki_correct')!.permission.roles).toEqual(['admin', 'member', 'agent'])
    expect(byName.get('brain.wiki_correct')!.auditClass).toBe('mutate')
    expect(byName.get('brain.wiki_revert')!.auditClass).toBe('mutate')
    for (const name of ['brain.wiki_revert', 'brain.wiki_rebuild', 'brain.wiki_schema_get', 'brain.wiki_schema_set']) expect(byName.get(name)!.permission.roles).toEqual(['admin'])
    expect(byName.get('brain.wiki_rebuild')!.auditClass).toBe('mutate')
    expect(byName.get('brain.wiki_schema_set')!.auditClass).toBe('mutate')
  })

  it('reads the index, pages, log and history; an unknown page’s history is a not-found error', async () => {
    expect(await byName.get('brain.wiki_index')!.handler(ctx, {})).toMatchObject({ pages: 1 })
    expect(await byName.get('brain.wiki_read')!.handler(ctx, { slugs: ['project/x'] })).toMatchObject({ pages: [{ slug: 'project/x' }] })
    expect(await byName.get('brain.wiki_log')!.handler(ctx, { limit: 5 })).toEqual({ lines: [] })
    expect(deps.log).toHaveBeenCalledWith(5)
    expect(await byName.get('brain.wiki_history')!.handler(ctx, { slug: 'project/x' })).toEqual({ slug: 'project/x', revisions: [] })
    await expect(byName.get('brain.wiki_history')!.handler(ctx, { slug: 'nope' })).rejects.toThrow(/No wiki page/)
  })

  it('rebuild and schema_set act as the calling admin', async () => {
    expect(await byName.get('brain.wiki_rebuild')!.handler(ctx, {})).toEqual({ removedPages: 3, requeuedItems: 9 })
    expect(deps.rebuild).toHaveBeenCalledWith('u_admin')
    expect(await byName.get('brain.wiki_schema_set')!.handler(ctx, { body: '# new' })).toEqual({ version: 2 })
    expect(deps.schemaSet).toHaveBeenCalledWith('# new', 'u_admin')
    expect(await byName.get('brain.wiki_schema_get')!.handler(ctx, {})).toEqual({ version: 1, body: '# conventions', setBy: null })
  })

  it('correct records the statement for the person the caller works for; an unknown page is invalid input', async () => {
    const member = { principal: { id: 'u_anna', kind: 'human', roles: ['member'] }, requestId: 'r' } as unknown as ToolContext
    expect(await byName.get('brain.wiki_correct')!.handler(member, { slug: 'stakeholder/acme', statement: ' Acme pays 40 EUR. ' })).toEqual({ slug: 'stakeholder/acme', correctionId: 'c1' })
    expect(deps.correct).toHaveBeenCalledWith({ slug: 'stakeholder/acme', statement: 'Acme pays 40 EUR.', userId: 'u_anna' })
    await expect(byName.get('brain.wiki_correct')!.handler(member, { slug: 'nope', statement: 'x' })).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(byName.get('brain.wiki_correct')!.handler(member, { slug: 'x', statement: '  ' })).rejects.toThrow()
  })

  it('revert restores a version as the calling admin', async () => {
    expect(await byName.get('brain.wiki_revert')!.handler(ctx, { slug: 'topic/t', version: 1 })).toEqual({ slug: 'topic/t', version: 11 })
    expect(deps.revert).toHaveBeenCalledWith('topic/t', 1, 'u_admin')
    await expect(byName.get('brain.wiki_revert')!.handler(ctx, { slug: 'topic/t', version: 0 })).rejects.toThrow()
  })

  it('refuses malformed input', async () => {
    await expect(byName.get('brain.wiki_read')!.handler(ctx, { slugs: [] })).rejects.toThrow()
    await expect(byName.get('brain.wiki_schema_set')!.handler(ctx, { body: '  ' })).rejects.toThrow()
    await expect(byName.get('brain.wiki_index')!.handler(ctx, { x: 1 })).rejects.toThrow()
  })
})
