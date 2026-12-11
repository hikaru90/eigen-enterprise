import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ToolContext } from 'eigen-sdk/official'
import { LlmNotConfiguredError } from '$lib/server/llm/errors'
import type { SuggestChat } from './archive-suggest'
import { memoryEditLockStore } from './locks'
import { DRIVE_REVISION_TOOL_NAMES, DRIVE_TOOL_NAMES, DRIVE_WRITE_TOOLS } from './manifest'
import { memoryDriveAccess } from './memory-access'
import { createDriveService, DriveError } from './service'
import { diskBlobStore } from 'eigen-sdk/official/test-kernel'
import { memoryDriveStore } from './store'
import { createDriveTools } from './tools'

// Contribute d046cd3f: revisions switchable on/off, diffs visible, and an AI summary on request.
const dirs: string[] = []
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
})

const ctx: ToolContext = { principal: { id: 'alice', kind: 'human', roles: ['member'] }, requestId: 'r' }
const answer = (content: string) => ({ choices: [{ message: { content } }] })

async function setup(chat: SuggestChat) {
  const dir = await mkdtemp(join(tmpdir(), 'drive-revtools-'))
  dirs.push(dir)
  let t = Date.parse('2026-12-01T10:00:00Z')
  const drive = createDriveService({
    store: memoryDriveStore(),
    blobs: diskBlobStore(dir, Buffer.alloc(32, 7)),
    access: memoryDriveAccess({ users: { alice: { role: 'member', name: 'Alice' } } }),
    maxUploadBytes: 1 << 20,
    locks: memoryEditLockStore(),
    now: () => new Date((t += 1000)),
  })
  const tools = createDriveTools({ service: async () => drive, chat })
  const run = (name: string, input: unknown) => {
    const tool = tools.find((x) => x.name === name)
    if (!tool) throw new Error(`no tool ${name}`)
    return tool.handler(ctx, input) as Promise<Record<string, unknown>>
  }
  const doc = await drive.createDocument({ kind: 'user', userId: 'alice' }, null, 'md', 'plan')
  const v1 = await drive.writeText({ kind: 'user', userId: 'alice' }, doc.id, 'Launch in May\nBudget 10k')
  const v2 = await drive.writeText({ kind: 'user', userId: 'alice' }, doc.id, 'Launch in June\nBudget 10k')
  return { run, doc, v1: v1.revision.id, v2: v2.revision.id }
}

describe('drive revision tools', () => {
  it('are registry tools in the drive manifest; switching is a write that waits on the approval mode', () => {
    for (const n of DRIVE_REVISION_TOOL_NAMES) expect(DRIVE_TOOL_NAMES).toContain(n)
    expect(DRIVE_WRITE_TOOLS).toContain('drive.set_keep_revisions')
  })

  it('switches keeping revisions off and on; drive.list_revisions says which', async () => {
    const { run, doc } = await setup(vi.fn())
    expect(await run('drive.list_revisions', { file_id: doc.id })).toMatchObject({ keepRevisions: true })
    expect(await run('drive.set_keep_revisions', { file_id: doc.id, keep: false })).toMatchObject({ keepRevisions: false })
    expect(await run('drive.list_revisions', { file_id: doc.id })).toMatchObject({ keepRevisions: false })
  })

  it('shows the diff between two revisions as +/- lines', async () => {
    const { run, doc, v1, v2 } = await setup(vi.fn())
    const d = await run('drive.diff_revisions', { file_id: doc.id, from_revision_id: v1, to_revision_id: v2 })
    expect(d).toMatchObject({ added: 1, removed: 1 })
    expect(d.text).toBe('- Launch in May\n+ Launch in June\n  Budget 10k')
  })

  it('summarises the diff through the gateway, task drive.revision_summary', async () => {
    const chat = vi.fn<SuggestChat>(async () => answer('The launch moved from May to June.'))
    const { run, doc, v1 } = await setup(chat)
    const out = await run('drive.summarize_revision_diff', { file_id: doc.id, from_revision_id: v1 })
    expect(out).toMatchObject({ summary: 'The launch moved from May to June.', unchanged: false })
    expect(chat).toHaveBeenCalledTimes(1)
    const call = chat.mock.calls[0]![0]
    expect(call).toMatchObject({ userId: 'alice', task: 'drive.revision_summary' })
    expect(String(call.messages[1]!.content)).toContain('+ Launch in June')
  })

  it('asks no model when nothing changed, and fails loud without an AI provider', async () => {
    const chat = vi.fn<SuggestChat>(async () => {
      throw new LlmNotConfiguredError('none')
    })
    const { run, doc, v1, v2 } = await setup(chat)
    expect(await run('drive.summarize_revision_diff', { file_id: doc.id, from_revision_id: v2 })).toMatchObject({ summary: null, unchanged: true })
    expect(chat).not.toHaveBeenCalled()
    await expect(run('drive.summarize_revision_diff', { file_id: doc.id, from_revision_id: v1, to_revision_id: v2 })).rejects.toThrow(DriveError)
  })
})
