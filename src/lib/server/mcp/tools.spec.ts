import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  runCaptureThoughtTool,
  runCreateTextFileTool,
  runDeleteThoughtTool,
  runEditThoughtTool,
  runRetrieveThoughtsTool,
  runSearchTextFilesTool,
} from './tools'

const {
  searchThoughtsMock,
  captureThoughtMock,
  listThoughtsMock,
  editStoredThoughtMock,
  archiveThoughtForUserMock,
  getDbSelectMock,
  loadTemporalContextByThoughtIdsMock,
  createTextFileMock,
  searchTextFilesMock,
  resolveMcpCaptureAuthorshipMock,
  listProjectsForUserMock,
  orderTaskInProjectMock,
  generateProjectPlanMock,
  createProjectMock,
  updateProjectLabelMock,
  updateProjectStatusMock,
  dismissProjectMock,
} = vi.hoisted(() => ({
  searchThoughtsMock: vi.fn(),
  captureThoughtMock: vi.fn(),
  listThoughtsMock: vi.fn(),
  editStoredThoughtMock: vi.fn(),
  archiveThoughtForUserMock: vi.fn(),
  getDbSelectMock: vi.fn(),
  loadTemporalContextByThoughtIdsMock: vi.fn(),
  createTextFileMock: vi.fn(),
  searchTextFilesMock: vi.fn(),
  resolveMcpCaptureAuthorshipMock: vi.fn(),
  listProjectsForUserMock: vi.fn(),
  orderTaskInProjectMock: vi.fn(),
  generateProjectPlanMock: vi.fn(),
  createProjectMock: vi.fn(),
  updateProjectLabelMock: vi.fn(),
  updateProjectStatusMock: vi.fn(),
  dismissProjectMock: vi.fn(),
}))

vi.mock('$lib/server/memory/project-list', () => ({
  listProjectsForUser: listProjectsForUserMock,
  createProject: createProjectMock,
  updateProjectLabel: updateProjectLabelMock,
  updateProjectStatus: updateProjectStatusMock,
  dismissProject: dismissProjectMock,
}))

vi.mock('$lib/server/memory/generate-project-plan', () => ({
  generateProjectPlan: generateProjectPlanMock,
}))

vi.mock('$lib/server/memory/project-task-sequence', async (importOriginal) => {
  const actual = await importOriginal<typeof import('$lib/server/memory/project-task-sequence')>()
  return {
    ...actual,
    orderTaskInProject: orderTaskInProjectMock,
  }
})

vi.mock('$lib/server/memory/temporal-context', () => ({
  loadTemporalContextByThoughtIds: loadTemporalContextByThoughtIdsMock,
  compactTemporalFieldsForMcp: vi.fn(
    (ctx: { temporalStatus: string; temporalEvents: unknown[] } | undefined, _now: Date) => {
      if (!ctx || ctx.temporalStatus === 'none') {
        return { temporalStatus: 'none', temporalSummary: undefined }
      }
      return {
        temporalStatus: ctx.temporalStatus,
        temporalSummary: '"task" (Jun 2, 2026) — EXPIRED',
      }
    },
  ),
  enhanceSnippetWithTemporalContext: vi.fn(
    (input: { snippet: string; storedAt: Date; temporalSummary?: string }) =>
      `${input.snippet} (stored ${input.storedAt.toISOString().slice(0, 10)}${input.temporalSummary ? `; ${input.temporalSummary}` : ''})`,
  ),
}))

vi.mock('$lib/server/retrieval/service', () => ({
  searchThoughts: searchThoughtsMock,
}))

vi.mock('$lib/server/capture/service', () => ({
  captureThought: captureThoughtMock,
  listThoughts: listThoughtsMock,
  editStoredThought: editStoredThoughtMock,
}))

vi.mock('$lib/server/memory/lifecycle', () => ({
  archiveThoughtForUser: archiveThoughtForUserMock,
}))

vi.mock('$lib/server/db', () => ({
  getDb: () => ({
    select: getDbSelectMock,
  }),
}))

const { listTeamProjectsMock } = vi.hoisted(() => ({ listTeamProjectsMock: vi.fn(async () => [] as unknown[]) }))
// Whose items they are (shared Memory): owners resolved by name; colleagues' shared projects.
vi.mock('$lib/server/memory/memory-owners', () => ({
  ownerNameOf: vi.fn(async () => 'Me'),
  shownThoughtOwnersOf: vi.fn(
    async (_readerId: string, ids: string[]) => new Map(ids.map((id) => [id, { id, name: id === 'u1' ? 'Me' : 'Mara', kind: id === 'u1' ? 'human' : 'coworker' }])),
  ),
  withOwners: vi.fn(async (_readerId: string, items: Array<{ ownerId?: string }>) =>
    items.map((item) => ({ ...item, owner: { id: item.ownerId ?? 'u1', name: 'Me' } })),
  ),
}))
vi.mock('$lib/server/memory/team-projects', () => ({
  listTeamProjects: listTeamProjectsMock,
  loadProjectForReader: vi.fn(),
}))

vi.mock('$lib/server/text-files/service', () => ({
  createTextFile: createTextFileMock,
  searchTextFiles: searchTextFilesMock,
}))

vi.mock('$lib/server/memory/authorship', async (importOriginal) => {
  const actual = await importOriginal<typeof import('$lib/server/memory/authorship')>()
  return {
    ...actual,
    resolveMcpCaptureAuthorship: resolveMcpCaptureAuthorshipMock,
  }
})

function mockThoughtRow(row: Record<string, unknown> | null) {
  getDbSelectMock.mockReturnValue({
    from: vi.fn(() => ({
      where: vi.fn(() => ({
        limit: vi.fn(async () => (row ? [row] : [])),
      })),
    })),
  })
}

describe('MCP tools', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    loadTemporalContextByThoughtIdsMock.mockResolvedValue(new Map())
    searchTextFilesMock.mockResolvedValue([])
    resolveMcpCaptureAuthorshipMock.mockResolvedValue({
      author: 'user',
      authorLabel: null,
      authorKeyId: null,
    })
  })

  it('rejects invalid search threshold', async () => {
    await expect(
      runRetrieveThoughtsTool({ userId: 'u1' }, { query: 'x', threshold: 2 }),
    ).rejects.toThrow(/Invalid threshold/)
  })

  it('rejects whitespace thought_id', async () => {
    await expect(
      runEditThoughtTool({ userId: 'u1' }, { thought_id: '  ', edit_request: 'fix' }),
    ).rejects.toThrow(/Invalid thought_id/)
  })

  it('returns thought not found as error', async () => {
    mockThoughtRow(null)
    await expect(
      runEditThoughtTool({ userId: 'u1' }, { thought_id: 't1', edit_request: 'fix' }),
    ).rejects.toThrow(/Thought not found/)
    expect(editStoredThoughtMock).not.toHaveBeenCalled()
  })

  it('runCaptureThoughtTool persists raw and returns id+status+thought', async () => {
    captureThoughtMock.mockResolvedValue({
      id: 't1',
      normalizedText: 'hi',
      queueStatus: 'pending',
    })
    const out = await runCaptureThoughtTool({ userId: 'u1' }, { raw: 'hi' })
    expect(captureThoughtMock).toHaveBeenCalledWith('u1', 'hi', {
      source: 'mcp',
      author: 'user',
      authorLabel: null,
      authorKeyId: null,
    })
    expect(out).toEqual({
      thoughtId: 't1',
      status: 'pending',
      thought: { id: 't1', normalizedText: 'hi', queueStatus: 'pending' },
    })
  })

  it('runCaptureThoughtTool labels agent authorship from MCP Bearer API key', async () => {
    captureThoughtMock.mockResolvedValue({ id: 't1', queueStatus: 'pending' })
    resolveMcpCaptureAuthorshipMock.mockResolvedValue({
      author: 'agent',
      authorLabel: 'Cursor',
      authorKeyId: 'key-1',
    })
    await runCaptureThoughtTool(
      { userId: 'u1', authenticatedApiKey: { id: 'key-1', name: 'Cursor' } },
      { raw: 'agent note' },
    )
    expect(resolveMcpCaptureAuthorshipMock).toHaveBeenCalledWith({
      authorPrefix: undefined,
      asUser: false,
      authenticatedApiKey: { id: 'key-1', name: 'Cursor' },
    })
    expect(captureThoughtMock).toHaveBeenCalledWith('u1', 'agent note', {
      source: 'agent',
      author: 'agent',
      authorLabel: 'Cursor',
      authorKeyId: 'key-1',
    })
  })

  it('runCaptureThoughtTool honors as_user on MCP API key auth', async () => {
    captureThoughtMock.mockResolvedValue({ id: 't1', queueStatus: 'pending' })
    await runCaptureThoughtTool(
      { userId: 'u1', authenticatedApiKey: { id: 'key-1', name: 'Cursor' } },
      { raw: 'human note', as_user: true },
    )
    expect(captureThoughtMock).toHaveBeenCalledWith('u1', 'human note', {
      source: 'mcp',
      author: 'user',
      authorLabel: null,
      authorKeyId: null,
    })
  })

  it('runCaptureThoughtTool rejects empty/whitespace raw and non-object args', async () => {
    await expect(runCaptureThoughtTool({ userId: 'u1' }, { raw: '   ' })).rejects.toThrow(
      /raw is required/,
    )
    await expect(runCaptureThoughtTool({ userId: 'u1' }, null)).rejects.toThrow(/raw is required/)
  })

  it('runRetrieveThoughtsTool lists recent thoughts when query is omitted', async () => {
    listThoughtsMock.mockResolvedValue([
      {
        id: 't1',
        ownerId: 'u1',
        normalizedText: 'hello world',
        category: 'thought',
        createdAt: new Date('2024-01-01'),
        embedding: Array.from({ length: 1536 }, () => 0.1),
      },
    ])
    const out = (await runRetrieveThoughtsTool({ userId: 'u1' }, { top_k: 5 })) as {
      count: number
      results: Array<Record<string, unknown>>
    }
    expect(searchThoughtsMock).not.toHaveBeenCalled()
    expect(listThoughtsMock).toHaveBeenCalledWith('u1', {
      limit: 5,
      fields: 'snippet',
      cursor: undefined,
      authorFilter: 'user',
      reach: 'all',
    })
    expect(out.count).toBe(1)
    expect(out.results[0]).toMatchObject({
      id: 't1',
      category: 'thought',
      snippet: expect.stringContaining('hello world'),
      temporalStatus: 'none',
      createdAt: '2024-01-01T00:00:00.000Z',
    })
  })

  it('runRetrieveThoughtsTool treats whitespace-only query as recent browse', async () => {
    listThoughtsMock.mockResolvedValue([])
    await runRetrieveThoughtsTool({ userId: 'u1' }, { query: '   ', top_k: 3 })
    expect(listThoughtsMock).toHaveBeenCalledWith('u1', {
      limit: 3,
      fields: 'snippet',
      cursor: undefined,
      authorFilter: 'user',
      reach: 'all',
    })
    expect(searchThoughtsMock).not.toHaveBeenCalled()
  })

  it('runRetrieveThoughtsTool uses recent browse when order is created_at even with a query', async () => {
    listThoughtsMock.mockResolvedValue([])
    await runRetrieveThoughtsTool(
      { userId: 'u1' },
      { query: 'eigenenterprise recent thoughts', order: 'created_at', top_k: 10 },
    )
    expect(listThoughtsMock).toHaveBeenCalledWith('u1', {
      limit: 10,
      fields: 'snippet',
      cursor: undefined,
      authorFilter: 'user',
      reach: 'all',
    })
    expect(searchThoughtsMock).not.toHaveBeenCalled()
  })

  it('runRetrieveThoughtsTool uses fast mode and snippet shape by default', async () => {
    searchThoughtsMock.mockResolvedValue([
      {
        id: 'a',
        ownerId: 'u1',
        normalizedText: 'long normalized text here',
        category: 'thought',
        score: 0.02,
        vectorScore: 0.02,
        graphScore: 0,
        createdAt: new Date('2026-06-02T10:00:00.000Z'),
      },
    ])
    const out = (await runRetrieveThoughtsTool({ userId: 'u1' }, { query: 'hello' })) as {
      count: number
      results: Array<Record<string, unknown>>
    }
    expect(searchThoughtsMock).toHaveBeenCalledWith({
      userId: 'u1',
      query: 'hello',
      topK: 10,
      authorFilter: 'user',
      reach: 'all',
    })
    expect(out.count).toBe(1)
    expect(out.results[0]).toMatchObject({
      id: 'a',
      category: 'thought',
      temporalStatus: 'none',
      createdAt: '2026-06-02T10:00:00.000Z',
    })
    expect(out.results[0].snippet).toContain('stored 2026-06-02')
    expect(out.results[0]).not.toHaveProperty('normalizedText')
  })

  it('runRetrieveThoughtsTool includes temporal expiry fields when events exist', async () => {
    searchThoughtsMock.mockResolvedValue([
      {
        id: 'a',
        ownerId: 'u1',
        normalizedText: 'ich würde heute nachmittag die app trennen',
        category: 'task',
        score: 0.02,
        vectorScore: 0.02,
        graphScore: 0,
        createdAt: new Date('2026-06-02T10:00:00.000Z'),
      },
    ])
    loadTemporalContextByThoughtIdsMock.mockResolvedValue(
      new Map([
        [
          'a',
          {
            temporalStatus: 'expired',
            temporalEvents: [
              {
                kind: 'reminder',
                semanticSummary: 'separate app',
                activePeriod: '[2026-06-02T12:00:00.000Z,2026-06-02T18:00:00.000Z)',
                expired: true,
              },
            ],
          },
        ],
      ]),
    )
    const out = (await runRetrieveThoughtsTool({ userId: 'u1' }, { query: 'task' })) as {
      results: Array<Record<string, unknown>>
    }
    expect(out.results[0]).toMatchObject({
      temporalStatus: 'expired',
      temporalSummary: expect.stringContaining('EXPIRED'),
    })
  })

  it('runRetrieveThoughtsTool passes relational queries through to searchThoughts', async () => {
    searchThoughtsMock.mockResolvedValue([])
    await runRetrieveThoughtsTool({ userId: 'u1' }, { query: 'Who is Jonas?' })
    expect(searchThoughtsMock).toHaveBeenCalledWith({
      userId: 'u1',
      query: 'Who is Jonas?',
      topK: 10,
      authorFilter: 'user',
      reach: 'all',
    })
  })

  it('runRetrieveThoughtsTool omits authorFilter when author is all', async () => {
    searchThoughtsMock.mockResolvedValue([])
    await runRetrieveThoughtsTool({ userId: 'u1' }, { query: 'hello', author: 'all' })
    expect(searchThoughtsMock).toHaveBeenCalledWith({
      userId: 'u1',
      query: 'hello',
      topK: 10,
      reach: 'all',
    })
    expect(searchTextFilesMock).toHaveBeenCalledWith('u1', {
      query: 'hello',
      topK: 10,
    })
  })

  it('runRetrieveThoughtsTool omits authorFilter when include_agent is true', async () => {
    searchThoughtsMock.mockResolvedValue([])
    await runRetrieveThoughtsTool({ userId: 'u1' }, { query: 'hello', include_agent: true })
    expect(searchThoughtsMock).toHaveBeenCalledWith({
      userId: 'u1',
      query: 'hello',
      topK: 10,
      reach: 'all',
    })
  })

  it('runRetrieveThoughtsTool passes authorFilter agent when requested', async () => {
    searchThoughtsMock.mockResolvedValue([])
    await runRetrieveThoughtsTool({ userId: 'u1' }, { query: 'hello', author: 'agent' })
    expect(searchThoughtsMock).toHaveBeenCalledWith({
      userId: 'u1',
      query: 'hello',
      topK: 10,
      authorFilter: 'agent',
      reach: 'all',
    })
    expect(searchTextFilesMock).toHaveBeenCalledWith('u1', {
      query: 'hello',
      topK: 10,
      authorFilter: 'agent',
    })
  })

  it('runRetrieveThoughtsTool filters by normalized RRF threshold when provided', async () => {
    searchThoughtsMock.mockResolvedValue([
      {
        id: 'a',
        ownerId: 'u1',
        normalizedText: 'A',
        category: 'thought',
        score: 0.6,
        vectorScore: 0.6,
        graphScore: 0,
        createdAt: new Date('2026-06-02T10:00:00.000Z'),
      },
      {
        id: 'b',
        ownerId: 'u1',
        normalizedText: 'B',
        category: 'thought',
        score: 0.2,
        vectorScore: 0.2,
        graphScore: 0,
        createdAt: new Date('2026-06-02T10:00:00.000Z'),
      },
    ])
    const out = (await runRetrieveThoughtsTool(
      { userId: 'u1' },
      { query: 'hi', top_k: 5, threshold: 0.5 },
    )) as { results: Array<{ id: string }> }
    expect(out.results).toEqual([
      {
        id: 'a',
        category: 'thought',
        snippet: expect.stringContaining('A'),
        scoreNormalized: expect.any(Number),
        createdAt: '2026-06-02T10:00:00.000Z',
        temporalStatus: 'none',
        owner: { id: 'u1', name: 'Me', kind: 'human' },
        editable: true,
      },
    ])
  })

  it('runRetrieveThoughtsTool reaches the co-workers’ thoughts, marks each with its owner and editable, and reads their dates where they live', async () => {
    searchThoughtsMock.mockResolvedValue([
      { id: 'mine', ownerId: 'u1', normalizedText: 'Mine', category: 'thought', score: 0.6, vectorScore: 0.6, graphScore: 0, createdAt: new Date('2026-06-02T10:00:00.000Z') },
      { id: 'theirs', ownerId: 'cw1', normalizedText: 'Theirs', category: 'thought', author: 'agent', authorLabel: 'Mara', score: 0.5, vectorScore: 0.5, graphScore: 0, createdAt: new Date('2026-06-02T10:00:00.000Z') },
    ])
    loadTemporalContextByThoughtIdsMock.mockResolvedValue(new Map())
    const out = (await runRetrieveThoughtsTool({ userId: 'u1' }, { query: 'hi' })) as {
      results: Array<{ id: string; owner: unknown; editable: boolean; authorLabel?: string }>
    }
    expect(searchThoughtsMock).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', reach: 'all', authorFilter: 'user' }))
    expect(out.results.map(({ id, owner, editable }) => ({ id, owner, editable }))).toEqual([
      { id: 'mine', owner: { id: 'u1', name: 'Me', kind: 'human' }, editable: true },
      { id: 'theirs', owner: { id: 'cw1', name: 'Mara', kind: 'coworker' }, editable: false },
    ])
    expect(out.results[1]!.authorLabel).toBe('Mara')
    expect(loadTemporalContextByThoughtIdsMock).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', thoughtIds: ['mine'] }))
    expect(loadTemporalContextByThoughtIdsMock).toHaveBeenCalledWith(expect.objectContaining({ userId: 'cw1', thoughtIds: ['theirs'] }))
  })

  it('runRetrieveThoughtsTool: scope mine | team | all picks the reach; anything else fails loud', async () => {
    searchThoughtsMock.mockResolvedValue([])
    for (const scope of ['mine', 'team', 'all'] as const) {
      await runRetrieveThoughtsTool({ userId: 'u1' }, { query: 'hi', scope })
      expect(searchThoughtsMock).toHaveBeenLastCalledWith(expect.objectContaining({ reach: scope }))
    }
    await expect(runRetrieveThoughtsTool({ userId: 'u1' }, { query: 'hi', scope: 'everyone' })).rejects.toThrow(/scope must be one of/)
  })

  it('runRetrieveThoughtsTool for an AI co-worker: its own thoughts are written by it, so no default author filter', async () => {
    searchThoughtsMock.mockResolvedValue([])
    await runRetrieveThoughtsTool({ userId: 'cw1', coworker: { name: 'Mara' } }, { query: 'hi' })
    expect(searchThoughtsMock).toHaveBeenLastCalledWith({ userId: 'cw1', query: 'hi', topK: 10, reach: 'all' })
    // An explicit author filter still applies.
    await runRetrieveThoughtsTool({ userId: 'cw1', coworker: { name: 'Mara' } }, { query: 'hi', author: 'agent' })
    expect(searchThoughtsMock).toHaveBeenLastCalledWith(expect.objectContaining({ authorFilter: 'agent' }))
  })

  it('runDeleteThoughtTool soft-archives by thought_id', async () => {
    archiveThoughtForUserMock.mockResolvedValue({ ok: true })
    const out = await runDeleteThoughtTool({ userId: 'u1' }, { thought_id: 't1' })
    expect(archiveThoughtForUserMock).toHaveBeenCalledWith('u1', 't1')
    expect(out).toEqual({ archived: true, thoughtId: 't1', status: 'archived' })
  })

  it('runDeleteThoughtTool accepts id alias from compact retrieve candidates', async () => {
    archiveThoughtForUserMock.mockResolvedValue({ ok: true })
    const out = await runDeleteThoughtTool(
      { userId: 'u1' },
      { id: '829b4cc7-ee30-403f-975b-f4663f52eb00' },
    )
    expect(archiveThoughtForUserMock).toHaveBeenCalledWith(
      'u1',
      '829b4cc7-ee30-403f-975b-f4663f52eb00',
    )
    expect(out).toEqual({
      archived: true,
      thoughtId: '829b4cc7-ee30-403f-975b-f4663f52eb00',
      status: 'archived',
    })
  })

  it('runCaptureThoughtTool resolves author prefix to agent authorship', async () => {
    resolveMcpCaptureAuthorshipMock.mockResolvedValue({
      author: 'agent',
      authorLabel: 'cursor',
      authorKeyId: 'key-1',
    })
    captureThoughtMock.mockResolvedValue({ id: 't1', queueStatus: 'pending' })
    await runCaptureThoughtTool({ userId: 'u1' }, { raw: 'hi', author: 'eigen_abcd' })
    expect(resolveMcpCaptureAuthorshipMock).toHaveBeenCalledWith({
      authorPrefix: 'eigen_abcd',
      asUser: false,
      authenticatedApiKey: undefined,
    })
    expect(captureThoughtMock).toHaveBeenCalledWith('u1', 'hi', {
      source: 'agent',
      author: 'agent',
      authorLabel: 'cursor',
      authorKeyId: 'key-1',
    })
  })

  it('runCaptureThoughtTool rejects unknown author prefix', async () => {
    resolveMcpCaptureAuthorshipMock.mockRejectedValue(
      new Error('No API key matches author prefix "bad"'),
    )
    await expect(
      runCaptureThoughtTool({ userId: 'u1' }, { raw: 'hi', author: 'bad' }),
    ).rejects.toThrow(/No API key matches/)
  })

  it('runCreateTextFileTool passes resolved authorship', async () => {
    resolveMcpCaptureAuthorshipMock.mockResolvedValue({
      author: 'agent',
      authorLabel: 'claude',
      authorKeyId: 'key-1',
    })
    createTextFileMock.mockResolvedValue({
      id: 'f1',
      title: 'Note',
      body: 'hello',
      author: 'agent',
      authorLabel: 'claude',
      authorKeyId: 'key-1',
      createdAt: '2026-07-16T00:00:00.000Z',
      updatedAt: '2026-07-16T00:00:00.000Z',
    })
    await runCreateTextFileTool(
      { userId: 'u1' },
      { body: 'hello', title: 'Note', author: 'eigen_xyz' },
    )
    expect(createTextFileMock).toHaveBeenCalledWith('u1', {
      title: 'Note',
      body: 'hello',
      authorship: {
        author: 'agent',
        authorLabel: 'claude',
        authorKeyId: 'key-1',
      },
      // Shared with the company unless private: true.
      visibility: 'company',
    })
  })

  it('runCreateTextFileTool returns sanitized payload without embedding', async () => {
    createTextFileMock.mockResolvedValue({
      id: 'f1',
      title: 'Note',
      body: 'hello',
      author: 'user',
      authorLabel: null,
      authorKeyId: null,
      createdAt: '2026-07-16T00:00:00.000Z',
      updatedAt: '2026-07-16T00:00:00.000Z',
    })
    const out = await runCreateTextFileTool({ userId: 'u1' }, { body: 'hello', title: 'Note' })
    expect(out).toMatchObject({ textFileId: 'f1', textFile: { body: 'hello' } })
    expect(out).not.toHaveProperty('embedding')
  })

  it('runCreateTextFileTool accepts title-only notes', async () => {
    createTextFileMock.mockResolvedValue({
      id: 'f2',
      title: 'shopping list',
      body: '',
      author: 'user',
      authorLabel: null,
      authorKeyId: null,
      createdAt: '2026-07-16T00:00:00.000Z',
      updatedAt: '2026-07-16T00:00:00.000Z',
    })
    const out = await runCreateTextFileTool({ userId: 'u1' }, { title: 'shopping list' })
    expect(createTextFileMock).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({ title: 'shopping list', body: undefined }),
    )
    expect(out).toMatchObject({ textFileId: 'f2', textFile: { title: 'shopping list', body: '' } })
  })

  it('runCreateTextFileTool rejects when title and body are both empty', async () => {
    await expect(runCreateTextFileTool({ userId: 'u1' }, {})).rejects.toThrow(
      /title or body is required/,
    )
    expect(createTextFileMock).not.toHaveBeenCalled()
  })

  it('runSearchTextFilesTool searches notes with author filter', async () => {
    searchTextFilesMock.mockResolvedValue([
      {
        id: 'f1',
        title: 'R',
        preview: 'x',
        lexicalScore: 1,
        updatedAt: '2026-01-01T00:00:00.000Z',
        author: 'user',
        authorLabel: null,
        authorKeyId: null,
      },
    ])
    const out = await runSearchTextFilesTool(
      { userId: 'u1' },
      { query: 'hello', top_k: 10, author: 'agent' },
    )
    expect(searchTextFilesMock).toHaveBeenCalledWith('u1', {
      query: 'hello',
      topK: 10,
      scope: 'all',
      authorFilter: 'agent',
    })
    expect(out).toMatchObject({ count: 1 })
  })

  it('runListProjectsTool lists the person’s projects and colleagues’ shared ones, each with owner and editable', async () => {
    listProjectsForUserMock.mockResolvedValue([{ entityId: 'p1', label: 'Mine', visibility: 'private', tasks: [], milestones: [] }])
    listTeamProjectsMock.mockResolvedValueOnce([
      { entityId: 'p9', label: 'Theirs', visibility: 'company', owner: { id: 'u2', name: 'Ana' }, editable: false, tasks: [], milestones: [] },
    ])
    const { runListProjectsTool } = await import('./tools')
    const out = (await runListProjectsTool({ userId: 'u1' }, {})) as { projects: unknown[] }
    expect(out.projects).toEqual([
      expect.objectContaining({ entityId: 'p1', owner: { id: 'u1', name: 'Me' }, editable: true, visibility: 'private' }),
      expect.objectContaining({ entityId: 'p9', owner: { id: 'u2', name: 'Ana' }, editable: false }),
    ])
    listTeamProjectsMock.mockClear()
    const mine = (await runListProjectsTool({ userId: 'u1' }, { scope: 'mine' })) as { projects: unknown[] }
    expect(mine.projects).toHaveLength(1)
    expect(listTeamProjectsMock).not.toHaveBeenCalled()
    await expect(runListProjectsTool({ userId: 'u1' }, { scope: 'everyone' })).rejects.toThrow(/scope/)
  })

  it('runListProjectsTool returns waterfall shape without embedding', async () => {
    listProjectsForUserMock.mockResolvedValue([
      {
        entityId: 'p1',
        label: 'Ship',
        status: 'active',
        source: 'manual',
        nextAction: {
          thoughtId: 't1',
          summary: 'Draft',
          itemId: 'task:t1',
        },
        openTaskCount: 2,
        targetDate: '2026-09-01T00:00:00.000Z',
        tasks: [
          { thoughtId: 't1', summary: 'Draft', itemId: 'task:t1', rank: 1 },
          { thoughtId: 't2', summary: 'Review', itemId: 'task:t2', rank: 2 },
        ],
        milestones: [
          {
            id: 'm1',
            label: 'Beta',
            targetDate: '2026-08-01T00:00:00.000Z',
            rank: 1,
            completedAt: null,
            linkedThoughtId: null,
          },
        ],
      },
    ])
    const { runListProjectsTool } = await import('./tools')
    const out = await runListProjectsTool({ userId: 'u1' }, {})
    expect(out).toMatchObject({
      count: 1,
      projects: [
        {
          entityId: 'p1',
          targetDate: '2026-09-01T00:00:00.000Z',
        },
      ],
    })
    const projects = (out as { projects: Array<{ tasks: unknown[]; milestones: unknown[] }> })
      .projects
    expect(projects[0]?.tasks).toHaveLength(2)
    expect(projects[0]?.tasks[0]).toMatchObject({ thoughtId: 't1', rank: 1 })
    expect(projects[0]?.milestones[0]).toMatchObject({ label: 'Beta' })
    expect(JSON.stringify(out)).not.toContain('embedding')
  })

  it('runOrderTaskInProjectTool renumbers via shared helper', async () => {
    orderTaskInProjectMock.mockResolvedValue({
      projectEntityId: 'p1',
      orderedThoughtIds: ['t2', 't1'],
    })
    const { runOrderTaskInProjectTool } = await import('./tools')
    const out = await runOrderTaskInProjectTool(
      { userId: 'u1' },
      { project_entity_id: 'p1', thought_id: 't2', rank: 1 },
    )
    expect(orderTaskInProjectMock).toHaveBeenCalledWith({
      userId: 'u1',
      projectEntityId: 'p1',
      thoughtId: 't2',
      rank: 1,
      afterThoughtId: undefined,
    })
    expect(out).toMatchObject({ projectEntityId: 'p1', orderedThoughtIds: ['t2', 't1'] })
    expect(JSON.stringify(out)).not.toContain('embedding')
  })

  it('runGenerateProjectPlanTool delegates to generateProjectPlan', async () => {
    generateProjectPlanMock.mockResolvedValue({
      projectEntityId: 'p1',
      projectLabel: 'Launch',
      targetDate: '2026-12-01T00:00:00.000Z',
      milestones: [],
      tasks: [
        {
          thoughtId: 't1',
          summary: 'Draft',
          rank: 1,
          isNextAction: true,
          suggestedStartAt: null,
          suggestedEndAt: null,
        },
      ],
    })
    const { runGenerateProjectPlanTool } = await import('./tools')
    const out = await runGenerateProjectPlanTool(
      { userId: 'u1' },
      { project_entity_id: 'p1', goal: 'Ship beta' },
    )
    expect(generateProjectPlanMock).toHaveBeenCalledWith({
      userId: 'u1',
      projectEntityId: 'p1',
      goal: 'Ship beta',
    })
    expect(out).toMatchObject({ projectEntityId: 'p1', tasks: [{ thoughtId: 't1' }] })
    expect(JSON.stringify(out)).not.toContain('embedding')
  })

  it('runCreateProjectTool creates a new project with label', async () => {
    createProjectMock.mockResolvedValue({
      entityId: 'p-new',
      label: 'New Project',
      status: 'active',
      source: 'manual',
    })
    const { runCreateProjectTool } = await import('./tools')
    const out = await runCreateProjectTool({ userId: 'u1' }, { label: 'New Project' })
    expect(createProjectMock).toHaveBeenCalledWith('u1', 'New Project', { status: 'active' })
    expect(out).toMatchObject({
      entityId: 'p-new',
      label: 'New Project',
      status: 'active',
      source: 'manual',
    })
  })

  it('runCreateProjectTool rejects empty label', async () => {
    const { runCreateProjectTool } = await import('./tools')
    await expect(runCreateProjectTool({ userId: 'u1' }, { label: '  ' })).rejects.toThrow(
      /label is required/,
    )
    expect(createProjectMock).not.toHaveBeenCalled()
  })

  it('runCreateProjectTool accepts someday status', async () => {
    createProjectMock.mockResolvedValue({
      entityId: 'p-someday',
      label: 'Someday Project',
      status: 'someday',
      source: 'manual',
    })
    const { runCreateProjectTool } = await import('./tools')
    const out = await runCreateProjectTool(
      { userId: 'u1' },
      { label: 'Someday Project', status: 'someday' },
    )
    expect(createProjectMock).toHaveBeenCalledWith('u1', 'Someday Project', { status: 'someday' })
    expect(out).toMatchObject({ status: 'someday' })
  })

  it('runEditProjectTool updates label', async () => {
    updateProjectLabelMock.mockResolvedValue({ entityId: 'p1', label: 'Updated Name' })
    const { runEditProjectTool } = await import('./tools')
    const out = await runEditProjectTool(
      { userId: 'u1' },
      { project_entity_id: 'p1', label: 'Updated Name' },
    )
    expect(updateProjectLabelMock).toHaveBeenCalledWith('u1', 'p1', 'Updated Name')
    expect(out).toMatchObject({ entityId: 'p1', label: 'Updated Name' })
  })

  it('runEditProjectTool updates status', async () => {
    updateProjectStatusMock.mockResolvedValue({ entityId: 'p1', status: 'completed' })
    const { runEditProjectTool } = await import('./tools')
    const out = await runEditProjectTool(
      { userId: 'u1' },
      { project_entity_id: 'p1', status: 'completed' },
    )
    expect(updateProjectStatusMock).toHaveBeenCalledWith('u1', 'p1', 'completed')
    expect(out).toMatchObject({ entityId: 'p1', status: 'completed' })
  })

  it('runEditProjectTool rejects when neither label nor status provided', async () => {
    const { runEditProjectTool } = await import('./tools')
    await expect(
      runEditProjectTool({ userId: 'u1' }, { project_entity_id: 'p1' }),
    ).rejects.toThrow(/At least one of label or status is required/)
  })

  it('runEditProjectTool rejects invalid status', async () => {
    const { runEditProjectTool } = await import('./tools')
    await expect(
      runEditProjectTool({ userId: 'u1' }, { project_entity_id: 'p1', status: 'invalid' }),
    ).rejects.toThrow(/Invalid status/)
  })

  it('runDeleteProjectTool dismisses project', async () => {
    listProjectsForUserMock.mockResolvedValue([
      { entityId: 'p1', label: 'To Delete', status: 'active' },
    ])
    dismissProjectMock.mockResolvedValue(undefined)
    const { runDeleteProjectTool } = await import('./tools')
    const out = await runDeleteProjectTool({ userId: 'u1' }, { project_entity_id: 'p1' })
    expect(dismissProjectMock).toHaveBeenCalledWith('u1', 'p1')
    expect(out).toMatchObject({ deleted: true, entityId: 'p1', label: 'To Delete' })
  })

  it('runDeleteProjectTool rejects non-existent project', async () => {
    listProjectsForUserMock.mockResolvedValue([])
    const { runDeleteProjectTool } = await import('./tools')
    await expect(
      runDeleteProjectTool({ userId: 'u1' }, { project_entity_id: 'p-nonexistent' }),
    ).rejects.toThrow(/Project not found/)
    expect(dismissProjectMock).not.toHaveBeenCalled()
  })

  it('never logs search queries, edit requests or project names — Memory text stays out of the logs', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    try {
      listThoughtsMock.mockResolvedValue([])
      searchThoughtsMock.mockResolvedValue([])
      await runRetrieveThoughtsTool({ userId: 'u1' }, { query: 'my secret worry' })
      await runRetrieveThoughtsTool(
        { userId: 'u1' },
        { query: 'my secret worry', order: 'created_at' },
      )
      await runEditThoughtTool(
        { userId: 'u1' },
        { thought_id: 't1', edit_request: 'my secret worry', raw_text: 'my secret worry' },
      ).catch(() => null)
      const { runCreateProjectTool, runEditProjectTool } = await import('./tools')
      createProjectMock.mockResolvedValue({
        entityId: 'p-new',
        label: 'Secret Project',
        status: 'active',
        source: 'manual',
      })
      await runCreateProjectTool({ userId: 'u1' }, { label: 'Secret Project' })
      updateProjectLabelMock.mockResolvedValue({ entityId: 'p1', label: 'Secret Project' })
      const { runDeleteProjectTool } = await import('./tools')
      await runEditProjectTool({ userId: 'u1' }, { project_entity_id: 'p1', label: 'Secret Project' })
      listProjectsForUserMock.mockResolvedValue([{ entityId: 'p1', label: 'Secret Project' }])
      dismissProjectMock.mockResolvedValue(undefined)
      await runDeleteProjectTool({ userId: 'u1' }, { project_entity_id: 'p1' })

      const logged = JSON.stringify(info.mock.calls)
      expect(logged).not.toContain('secret worry')
      expect(logged).not.toContain('Secret Project')
    } finally {
      info.mockRestore()
    }
  })
})
