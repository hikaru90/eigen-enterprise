import { randomUUID } from 'node:crypto'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { InMemoryApprovalModeStore, InMemoryApprovalStore } from '$lib/kernel/approvals'
import { InMemoryEventSink } from '$lib/kernel/events'
import { InMemoryActivationStore, type ModuleManifest } from '$lib/kernel/modules'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'
import type { VcsCommitter } from '$lib/kernel/vcs'
import { registerModuleTools } from '$lib/kernel/wiring'
import { officialModuleContext } from '$lib/module-host/context'
import { officialSdkServices } from '$lib/module-host/official-sdk'
import { loadOfficialDefinition } from '$lib/module-host/source'
import { buildKernel } from '../../../modules/index'

/**
 * The website module's page tools (its locked bundle, hikaru90/ee-mod-website in modules.lock.json)
 * through the core's registry pipeline: the tool.executed audit, the vcs commit (none when a call
 * fails), and an approval that covers only the page it was given for. Restored from
 * modules/website-pipeline.spec.ts (removed with the module source in e3edc216); the module-internal
 * checks (guard, list filters, …) live in the module's repo. The bundle's store is its production one
 * (website_content through ctx.data.db), so this runs against the test Postgres; every page it writes
 * carries this run's slug suffix and is deleted afterwards.
 */

const url = process.env.DATABASE_URL?.trim()

const ctx: ToolContext = {
  principal: { id: 'principal-1', kind: 'human', roles: ['admin', 'agent'] },
  requestId: 'req-1',
}

describe.skipIf(!url)('website tools (locked bundle) through the core registry pipeline', () => {
  let sql: postgres.Sql
  const run = randomUUID().slice(0, 8)
  const slug = (s: string) => `${s}-${run}`

  beforeAll(() => {
    sql = postgres(url!, { prepare: false, max: 2, onnotice: () => {} })
  })
  afterAll(async () => {
    await sql`delete from website_content where slug like ${`%-${run}`}`
    await sql.end()
  })

  async function makeKernel() {
    const sink = new InMemoryEventSink()
    const activations = new InMemoryActivationStore()
    const approvals = new InMemoryApprovalStore()
    const commits: string[] = []
    const vcs: VcsCommitter = {
      commit: async (message: string) => {
        commits.push(message)
        return 'deadbeef'
      },
    }
    const kernel = buildKernel({
      activations,
      eventSink: sink,
      approvalStore: approvals,
      approvalMode: new InMemoryApprovalModeStore('ask'),
      vcsCommitter: vcs,
    })
    const db = () => sql
    const moduleCtx = { ...officialModuleContext(kernel), db, ...officialSdkServices('website', kernel, db) }
    const definition = await loadOfficialDefinition('website')
    if (!kernel.modules.get('website')) kernel.modules.registerOfficialModule(definition.manifest as ModuleManifest)
    registerModuleTools(kernel.registry, kernel.modules, (await definition.tools(moduleCtx)) as ToolDescriptor[], {
      removable: true,
    })
    await activations.set('website', true)
    const pageRow = async (s: string) =>
      (await sql<{ title: string }[]>`select title from website_content where slug = ${s}`)[0] ?? null
    return { kernel, registry: kernel.registry, sink, commits, pageRow }
  }

  it('create_page runs the full mutate pipeline: store write, audit event, vcs commit', async () => {
    const { registry, sink, commits, pageRow } = await makeKernel()
    const about = slug('about')

    const result = await registry.execute('website.create_page', { slug: about, title: 'About', body: '# About' }, ctx)
    expect(result).toMatchObject({ slug: about, title: 'About', visibility: 'private' })
    expect(await pageRow(about)).not.toBeNull()

    const audits = sink.events.filter((e) => e.type === 'tool.executed')
    expect(audits).toHaveLength(1)
    expect(audits[0]).toMatchObject({
      type: 'tool.executed',
      principalId: 'principal-1',
      payload: { tool: 'website.create_page', auditClass: 'mutate', ok: true },
    })
    expect(commits).toEqual(['tool website.create_page by principal-1'])
  })

  it('duplicate slug fails loud through the pipeline: no silent overwrite, audit ok:false, no vcs commit', async () => {
    const { registry, sink, commits, pageRow } = await makeKernel()
    const a = slug('dup')
    await registry.execute('website.create_page', { slug: a, title: 'First', body: 'x' }, ctx)
    sink.events.length = 0

    await expect(
      registry.execute('website.create_page', { slug: a, title: 'Second', body: 'y' }, ctx),
    ).rejects.toThrow(new RegExp(`duplicate website slug: ${a}`))

    expect((await pageRow(a))?.title).toBe('First')
    const audits = sink.events.filter((e) => e.type === 'tool.executed')
    expect(audits).toHaveLength(1)
    expect(audits[0].payload).toMatchObject({ tool: 'website.create_page', ok: false })
    // the only commit is from the first, successful create — the failed one commits nothing
    expect(commits).toEqual(['tool website.create_page by principal-1'])
  })

  it('delete_page waits for a person every time, then deletes exactly the approved page', async () => {
    const { registry, sink, pageRow } = await makeKernel()
    const a = slug('del-a')
    const b = slug('del-b')
    await registry.execute('website.create_page', { slug: a, title: 'A', body: 'x', kind: 'doc' }, ctx)
    await registry.execute('website.create_page', { slug: b, title: 'B', body: 'x', kind: 'doc' }, ctx)
    const agent: ToolContext = {
      principal: { id: 'orchestrator', kind: 'agent', roles: ['admin', 'agent'] },
      requestId: 'req-2',
    }

    const gated = await registry.execute('website.delete_page', { slug: a }, agent).catch((e) => e)
    expect(gated).toMatchObject({ code: 'approval_required' })
    expect(await pageRow(a)).not.toBeNull()

    await registry.getApprovalStore().decide(gated.details.approvalId, 'approved', 'the-owner')
    // The approval covers page a only.
    await expect(registry.execute('website.delete_page', { slug: b }, agent)).rejects.toMatchObject({
      code: 'approval_required',
    })
    await expect(registry.execute('website.delete_page', { slug: a }, agent)).resolves.toMatchObject({ slug: a })
    expect(await pageRow(a)).toBeNull()
    expect(await pageRow(b)).not.toBeNull()
    expect(sink.events.filter((e) => e.type === 'tool.executed').at(-1)?.payload).toMatchObject({
      tool: 'website.delete_page',
      ok: true,
      activity: 'Deleted the A page',
    })
  })

  it('read tools emit audit but never vcs-commit', async () => {
    const { registry, sink, commits } = await makeKernel()

    await registry.execute('website.list_pages', {}, ctx)
    const audits = sink.events.filter((e) => e.type === 'tool.executed')
    expect(audits).toHaveLength(1)
    expect(audits[0].payload).toMatchObject({ auditClass: 'read', ok: true })
    expect(commits).toHaveLength(0)
  })

  it('gates on module activation (fail closed) and on principal roles', async () => {
    const { kernel, registry } = await makeKernel()
    await kernel.activations.set('website', false)
    await expect(registry.execute('website.get_page', { slug: slug('x') }, ctx)).rejects.toMatchObject({
      code: 'module_inactive',
    })

    await kernel.activations.set('website', true)
    await expect(
      registry.execute(
        'website.get_page',
        { slug: slug('x') },
        { ...ctx, principal: { id: 'p2', kind: 'human', roles: ['viewer'] } },
      ),
    ).rejects.toMatchObject({ code: 'permission_denied' })
  })
})
