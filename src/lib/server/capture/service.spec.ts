import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  captureThought,
  normalizeThoughtText,
  editStoredThought,
  setThoughtLifecycleStatus,
  relinkThoughtGraph,
  listThoughts,
  toPgVectorLiteral,
} from './service'

// Re-sealing keys to visibility (shared-memory-keys.ts) is covered by memory-sharing.integration.spec.ts.
const { reconcileThoughtKeysMock, reconcileProjectKeysMock } = vi.hoisted(() => ({
  reconcileThoughtKeysMock: vi.fn(async () => 0),
  reconcileProjectKeysMock: vi.fn(async () => 0),
}))
vi.mock('$lib/server/memory/shared-memory-keys', () => ({
  reconcileThoughtKeys: reconcileThoughtKeysMock,
  reconcileProjectKeys: reconcileProjectKeysMock,
}))
// Recording a closure on completion is covered by closures.pg.spec.ts and lifecycle.spec.ts.
vi.mock('$lib/server/tasks/closures', () => ({ syncThoughtClosure: vi.fn(async () => undefined) }))

const {
  queueCaptureMock,
  enrichQueuedThoughtMock,
  getDbMock,
  logActivityCallMock,
  createThoughtEmbeddingMock,
  upsertThoughtNodeMock,
  upsertThoughtRelationMock,
  removeThoughtGraphArtifactsMock,
  pruneCanonicalEntitiesWithNoThoughtLinksMock,
  resolveThoughtCategoryMock,
  enrichThoughtMock,
  reenrichThoughtMock,
  scheduleEnrichThoughtMock,
  applyThoughtEditRequestMock,
  resolveThoughtEditPlanMock,
  loadThoughtCaptureResultMock,
} = vi.hoisted(() => ({
  getDbMock: vi.fn(),
  logActivityCallMock: vi.fn(),
  createThoughtEmbeddingMock: vi.fn(),
  upsertThoughtNodeMock: vi.fn(),
  upsertThoughtRelationMock: vi.fn(),
  removeThoughtGraphArtifactsMock: vi.fn(),
  pruneCanonicalEntitiesWithNoThoughtLinksMock: vi.fn(),
  resolveThoughtCategoryMock: vi.fn(),
  enrichThoughtMock: vi.fn(),
  reenrichThoughtMock: vi.fn(),
  scheduleEnrichThoughtMock: vi.fn(),
  applyThoughtEditRequestMock: vi.fn(),
  resolveThoughtEditPlanMock: vi.fn(),
  loadThoughtCaptureResultMock: vi.fn(),
  queueCaptureMock: vi.fn(),
  enrichQueuedThoughtMock: vi.fn(),
}))

const defaultCaptureResult = {
  id: 'thought-1',
  normalizedText: 'raw input',
  category: 'task',
  metadata: { pipeline: 'ontology_llm_v1', categoryConfidence: 0.9, categoryAlternatives: [] },
  cues: [],
  enrichedAt: null,
  entities: [],
  temporalEvents: [],
  linkedThoughts: [],
  attachedFiles: [],
  enrichmentComplete: false,
  queueStatus: 'pending' as const,
}

vi.mock('$lib/server/db', () => ({
  getDb: getDbMock,
}))

vi.mock('$lib/server/crypto/tenant-encryption', () => ({
  encryptTenantValue: vi.fn(async ({ plaintext }: { plaintext: string }) => `enc:${plaintext}`),
  decryptTenantValue: vi.fn(async ({ ciphertext }: { ciphertext: string }) =>
    ciphertext.startsWith('enc:') ? ciphertext.slice(4) : ciphertext,
  ),
}))

vi.mock('$lib/server/ontology-db', () => ({
  ensureUserOntologySeeded: vi.fn(async () => undefined),
}))

vi.mock('$lib/server/activity/log-call', () => ({
  logActivityCall: logActivityCallMock,
}))

vi.mock('$lib/server/llm/embedding', () => ({
  createThoughtEmbedding: createThoughtEmbeddingMock,
}))

vi.mock('$lib/server/graph/age', () => ({
  upsertThoughtNode: upsertThoughtNodeMock,
  upsertThoughtRelation: upsertThoughtRelationMock,
  removeThoughtGraphArtifacts: removeThoughtGraphArtifactsMock,
}))

vi.mock('$lib/server/memory/canonical-entity-admin', () => ({
  pruneCanonicalEntitiesWithNoThoughtLinks: pruneCanonicalEntitiesWithNoThoughtLinksMock,
}))

vi.mock('$lib/server/ontology', async (importOriginal) => ({
  decidedCategoryMetadata: (await importOriginal<typeof import('$lib/server/ontology')>()).decidedCategoryMetadata,
  resolveThoughtCategory: resolveThoughtCategoryMock,
  maybeRefreshUserOntology: vi.fn(),
}))

vi.mock('$lib/server/capture/apply-thought-edit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('$lib/server/capture/apply-thought-edit')>()
  return {
    ...actual,
    applyThoughtEditRequest: applyThoughtEditRequestMock,
  }
})

// What a request does is the decision model's answer (thought-edit-intent.spec.ts).
vi.mock('$lib/server/capture/thought-edit-intent', () => ({
  resolveThoughtEditPlan: resolveThoughtEditPlanMock,
}))

vi.mock('$lib/server/memory/entity-graph-hints', () => ({
  loadIngestKnownEntityHints: vi.fn(async () => []),
}))

vi.mock('$lib/server/agents/notify', () => ({
  notifyThoughtCreated: vi.fn(),
  notifyThoughtEnriched: vi.fn(),
  notifyThoughtDeleted: vi.fn(),
  notifyThoughtUpdated: vi.fn(),
}))

/**
 * Enrichment is mocked here; pipeline behavior is tested in enrich.spec.ts.
 */
vi.mock('$lib/server/capture/enrich', () => ({
  enrichThought: enrichThoughtMock,
  reenrichThought: reenrichThoughtMock,
  scheduleEnrichThought: scheduleEnrichThoughtMock,
}))

vi.mock('$lib/server/capture/capture-result', () => ({
  loadThoughtCaptureResult: loadThoughtCaptureResultMock,
}))

vi.mock('$lib/server/memory/project-next-action', () => ({
  clearNextActionIfCompleted: vi.fn(async () => undefined),
}))

vi.mock('$lib/server/capture/queue-capture', () => ({
  queueCapture: queueCaptureMock,
}))

vi.mock('$lib/server/capture/enrich-queued-thought', () => ({
  enrichQueuedThought: enrichQueuedThoughtMock,
}))

describe('normalizeThoughtText', () => {
  it('normalizes whitespace and sets pipeline metadata', () => {
    const result = normalizeThoughtText('  hello   world  ')
    expect(result.normalized).toBe('hello world')
    expect(result.metadata.pipeline).toBe('ontology_llm_v1')
  })
})

describe('toPgVectorLiteral', () => {
  it('formats embedding numbers as a pgvector literal', () => {
    expect(toPgVectorLiteral([0.1, 0.2, 0.3])).toBe('[0.1,0.2,0.3]')
  })
})

/** Drizzle where mock: `.limit()` for single-row loads; bare await for multi-row cascades. */
function thenableWhere(limitRows: unknown[], awaitRows: unknown[] = []) {
  return {
    limit: vi.fn(async () => limitRows),
    then(onFulfilled?: (value: unknown) => unknown, onRejected?: (error: unknown) => unknown) {
      return Promise.resolve(awaitRows).then(onFulfilled, onRejected)
    },
  }
}

function makeLifecycleEditDb(existing: Record<string, unknown>, updated?: Record<string, unknown>) {
  const returning = updated ?? existing
  return {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => thenableWhere([existing], [])),
      })),
    })),
    update: vi.fn(() => ({
      set: vi.fn(() => ({
        where: vi.fn(() => ({
          returning: vi.fn(async () => [
            {
              id: (returning as { id: string }).id,
              category: (returning as { category: string }).category,
            },
          ]),
        })),
      })),
    })),
  }
}

describe('captureThought', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    queueCaptureMock.mockResolvedValue({
      thoughtId: 'thought-1',
      status: 'queued',
      normalizedText: 'raw input',
    })
    enrichQueuedThoughtMock.mockResolvedValue(undefined)
    loadThoughtCaptureResultMock.mockImplementation(async (_userId: string, thoughtId: string) => ({
      ...defaultCaptureResult,
      id: thoughtId,
    }))
  })

  it('queues capture and schedules background enrich by default', async () => {
    const stored = await captureThought('u1', 'raw input')

    expect(stored.id).toBe('thought-1')
    expect(queueCaptureMock).toHaveBeenCalledWith('u1', 'raw input', {
      source: 'api',
      skipWorker: false,
    })
    expect(enrichQueuedThoughtMock).not.toHaveBeenCalled()
    expect(loadThoughtCaptureResultMock).toHaveBeenCalledWith('u1', 'thought-1')
  })

  it('awaits enrichQueuedThought when awaitEnrichment is true', async () => {
    await captureThought('u1', 'raw input', { awaitEnrichment: true })
    expect(queueCaptureMock).toHaveBeenCalledWith('u1', 'raw input', {
      source: 'api',
      skipWorker: true,
    })
    expect(enrichQueuedThoughtMock).toHaveBeenCalledWith(
      'u1',
      'thought-1',
      expect.objectContaining({ onProgress: undefined }),
    )
  })

  it('emits tier-1 progress events on queue path', async () => {
    const phases: string[] = []
    await captureThought('u1', 'raw input', {
      onProgress: async (e) => {
        if (e.parallel) phases.push(...e.phases)
        else phases.push(e.phase)
      },
    })

    expect(phases).toEqual(['accounting', 'session', 'persist', 'graph'])
  })

  it('returns capture result from loadThoughtCaptureResult', async () => {
    loadThoughtCaptureResultMock.mockResolvedValue({
      ...defaultCaptureResult,
      normalizedText: 'captured normalized',
      metadata: { pipeline: 'ontology_llm_v1' },
    })

    const stored = await captureThought('u1', 'captured raw')

    expect(stored.normalizedText).toBe('captured normalized')
    expect(stored.metadata).toEqual(expect.objectContaining({ pipeline: 'ontology_llm_v1' }))
  })
})

describe('editStoredThought', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    createThoughtEmbeddingMock.mockResolvedValue([0.5, 0.5])
    resolveThoughtCategoryMock.mockResolvedValue({
      key: 'idea',
      ontologyEntityKindId: 'ek-idea',
      confidence: 0.9,
      alternatives: [],
      decisionId: 'dec-1',
      offered: ['idea', 'observation'],
    })
    reenrichThoughtMock.mockResolvedValue(undefined)
    loadThoughtCaptureResultMock.mockImplementation(async (_userId: string, thoughtId: string) => ({
      ...defaultCaptureResult,
      id: thoughtId,
      normalizedText: 'make shorter',
    }))
    applyThoughtEditRequestMock.mockImplementation(
      async (input: { existingRawText: string; editRequest: string }) => ({
        rawText: input.editRequest,
        summary: 'Text updated',
      }),
    )
    resolveThoughtEditPlanMock.mockResolvedValue({ changesText: true, status: null })
  })

  it('returns not_found when thought does not exist', async () => {
    const db = {
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => ({
            limit: vi.fn(async () => []),
          })),
        })),
      })),
    }
    getDbMock.mockReturnValue(db)

    const result = await editStoredThought('u1', 'missing', 'edit me')
    expect(result).toEqual({ ok: false, reason: 'not_found' })
  })

  it('updates and returns edited thought after awaiting reenrichThought', async () => {
    const existing = {
      id: 't1',
      userId: 'u1',
      rawText: 'hello',
      metadata: {},
      category: 'task',
      normalizedText: 'hello',
      lexicalText: 'hello',
    }
    const updated = {
      ...existing,
      rawText: 'make shorter',
      normalizedText: 'make shorter',
      lexicalText: 'make shorter',
    }
    const db = {
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => ({
            limit: vi.fn(async () => [existing]),
          })),
        })),
      })),
      update: vi.fn(() => ({
        set: vi.fn(() => ({
          where: vi.fn(() => ({
            returning: vi.fn(async () => [updated]),
          })),
        })),
      })),
    }
    getDbMock.mockReturnValue(db)

    const result = await editStoredThought('u1', 't1', 'make shorter')
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.thought.id).toBe('t1')
    }
    expect(resolveThoughtCategoryMock).toHaveBeenCalledWith({ userId: 'u1', normalized: 'make shorter' })
    expect(createThoughtEmbeddingMock).toHaveBeenCalledTimes(1)
    expect(upsertThoughtNodeMock).toHaveBeenCalledTimes(1)
    expect(reenrichThoughtMock).toHaveBeenCalledWith(
      'u1',
      't1',
      'make shorter',
      expect.objectContaining({ thoughtEmbedding: [0.5, 0.5] }),
    )
    expect(loadThoughtCaptureResultMock).toHaveBeenCalledWith('u1', 't1')
  })

  it('stores a verbatim text as the new thought body, without the model rewriting it (wish 2f296da6)', async () => {
    const existing = { id: 't1', userId: 'u1', rawText: 'hello', metadata: {}, category: 'task', normalizedText: 'hello', lexicalText: 'hello' }
    const updated = { ...existing, rawText: 'Call Acme on Friday', normalizedText: 'Call Acme on Friday', lexicalText: 'call acme on friday' }
    const db = {
      select: vi.fn(() => ({ from: vi.fn(() => ({ where: vi.fn(() => ({ limit: vi.fn(async () => [existing]) })) })) })),
      update: vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn(() => ({ returning: vi.fn(async () => [updated]) })) })) })),
    }
    getDbMock.mockReturnValue(db)

    const result = await editStoredThought('u1', 't1', 'Call Acme on Friday', { verbatim: true })
    expect(result.ok).toBe(true)
    expect(applyThoughtEditRequestMock).not.toHaveBeenCalled()
    expect(resolveThoughtEditPlanMock).not.toHaveBeenCalled()
    expect(resolveThoughtCategoryMock).toHaveBeenCalledWith({ userId: 'u1', normalized: 'Call Acme on Friday' })
    expect(reenrichThoughtMock).toHaveBeenCalledWith('u1', 't1', 'Call Acme on Friday', expect.anything())
  })

  it('keeps a category the person chose on a text edit: Clef is not asked (wish bb238b3f)', async () => {
    const existing = { id: 't1', userId: 'u1', rawText: 'hello', metadata: { categorySource: 'person' }, category: 'task', ontologyEntityKindId: 'ek-task', normalizedText: 'hello', lexicalText: 'hello' }
    const set = vi.fn((_values: Record<string, unknown>) => ({ where: vi.fn(() => ({ returning: vi.fn(async () => [{ ...existing, rawText: 'Call Acme', normalizedText: 'Call Acme' }]) })) }))
    const db = {
      select: vi.fn(() => ({ from: vi.fn(() => ({ where: vi.fn(() => ({ limit: vi.fn(async () => [existing]) })) })) })),
      update: vi.fn(() => ({ set })),
    }
    getDbMock.mockReturnValue(db)

    const result = await editStoredThought('u1', 't1', 'Call Acme', { verbatim: true })
    expect(result.ok).toBe(true)
    expect(resolveThoughtCategoryMock).not.toHaveBeenCalled()
    expect(set.mock.calls[0]![0]).toMatchObject({ category: 'task', ontologyEntityKindId: 'ek-task' })
  })

  it('a text edit re-decides the category with Clef and records the decision (categorySource clef)', async () => {
    const existing = { id: 't1', userId: 'u1', rawText: 'hello', metadata: {}, category: 'observation', normalizedText: 'hello', lexicalText: 'hello' }
    const set = vi.fn((_values: Record<string, unknown>) => ({ where: vi.fn(() => ({ returning: vi.fn(async () => [existing]) })) }))
    const db = {
      select: vi.fn(() => ({ from: vi.fn(() => ({ where: vi.fn(() => ({ limit: vi.fn(async () => [existing]) })) })) })),
      update: vi.fn(() => ({ set })),
    }
    getDbMock.mockReturnValue(db)

    await editStoredThought('u1', 't1', 'A new idea for the sales pitch', { verbatim: true })
    expect(set.mock.calls[0]![0]).toMatchObject({
      category: 'idea',
      metadata: expect.objectContaining({ categorySource: 'jev', categoryDecisionId: 'dec-1', categoryOffered: ['idea', 'observation'] }),
    })
  })

  it('a verbatim text that reads like "done" is still text, not a status change', async () => {
    const existing = { id: 't1', userId: 'u1', rawText: 'hello', metadata: {}, category: 'task', normalizedText: 'hello', lexicalText: 'hello' }
    const db = {
      select: vi.fn(() => ({ from: vi.fn(() => ({ where: vi.fn(() => ({ limit: vi.fn(async () => [existing]) })) })) })),
      update: vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn(() => ({ returning: vi.fn(async () => [{ ...existing, rawText: 'done', normalizedText: 'done', lexicalText: 'done' }]) })) })) })),
    }
    getDbMock.mockReturnValue(db)
    await editStoredThought('u1', 't1', 'done', { verbatim: true })
    expect(reenrichThoughtMock).toHaveBeenCalledWith('u1', 't1', 'done', expect.anything())
  })

  it('merges metadata when existing row has null decrypted metadata', async () => {
    const existing = {
      id: 't1',
      userId: 'u1',
      rawText: 'Buy milk',
      metadata: null,
      metadataEncrypted: 'enc:null',
      category: 'task',
      normalizedText: 'Buy milk',
      lexicalText: 'buy milk',
    }
    const updated = {
      ...existing,
      metadata: { status: 'completed', lastEditSummary: 'Marked complete' },
    }
    getDbMock.mockReturnValue(makeLifecycleEditDb(existing, updated))
    loadThoughtCaptureResultMock.mockResolvedValue({
      ...defaultCaptureResult,
      id: 't1',
      metadata: updated.metadata,
    })
    resolveThoughtEditPlanMock.mockResolvedValue({ changesText: false, status: 'completed' })

    const result = await editStoredThought('u1', 't1', 'mark as completed')
    expect(result.ok).toBe(true)
    expect(applyThoughtEditRequestMock).not.toHaveBeenCalled()
  })

  it('merges metadata when existing row has null metadata', async () => {
    const existing = {
      id: 't1',
      userId: 'u1',
      rawText: 'Buy milk',
      metadata: null,
      category: 'task',
      normalizedText: 'Buy milk',
      lexicalText: 'buy milk',
    }
    const updated = {
      ...existing,
      metadata: { status: 'completed', lastEditSummary: 'Marked complete' },
    }
    getDbMock.mockReturnValue(makeLifecycleEditDb(existing, updated))
    loadThoughtCaptureResultMock.mockResolvedValue({
      ...defaultCaptureResult,
      id: 't1',
      metadata: updated.metadata,
    })
    resolveThoughtEditPlanMock.mockResolvedValue({ changesText: false, status: 'completed' })

    const result = await editStoredThought('u1', 't1', 'mark as completed')
    expect(result.ok).toBe(true)
    expect(applyThoughtEditRequestMock).not.toHaveBeenCalled()
  })

  it('skips re-embed when completion-only edit leaves text unchanged', async () => {
    const existing = {
      id: 't1',
      userId: 'u1',
      rawText: 'Buy milk',
      metadata: { status: 'open' },
      category: 'task',
      normalizedText: 'Buy milk',
      lexicalText: 'buy milk',
    }
    const updated = {
      ...existing,
      metadata: { status: 'completed', lastEditSummary: 'Marked complete' },
    }
    getDbMock.mockReturnValue(makeLifecycleEditDb(existing, updated))
    loadThoughtCaptureResultMock.mockResolvedValue({
      ...defaultCaptureResult,
      id: 't1',
      metadata: updated.metadata,
    })
    resolveThoughtEditPlanMock.mockResolvedValue({ changesText: false, status: 'completed' })

    const result = await editStoredThought('u1', 't1', 'mark as completed')
    expect(result.ok).toBe(true)
    expect(applyThoughtEditRequestMock).not.toHaveBeenCalled()
    expect(createThoughtEmbeddingMock).not.toHaveBeenCalled()
    expect(reenrichThoughtMock).not.toHaveBeenCalled()
    expect(upsertThoughtNodeMock).not.toHaveBeenCalled()
    expect(removeThoughtGraphArtifactsMock).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u1', thoughtId: 't1' }),
    )
    expect(loadThoughtCaptureResultMock).toHaveBeenCalledWith('u1', 't1')
  })

  it('skips reenrich when LLM rewrites raw text but normalized body is unchanged on status change', async () => {
    const existing = {
      id: 't1',
      userId: 'u1',
      rawText: 'Buy  milk',
      metadata: { status: 'open' },
      category: 'task',
      normalizedText: 'Buy milk',
      lexicalText: 'buy milk',
    }
    const updated = {
      ...existing,
      metadata: { status: 'completed', lastEditSummary: 'Marked complete' },
    }
    getDbMock.mockReturnValue(makeLifecycleEditDb(existing, updated))
    loadThoughtCaptureResultMock.mockResolvedValue({
      ...defaultCaptureResult,
      id: 't1',
      normalizedText: 'Buy milk',
      metadata: updated.metadata,
    })
    resolveThoughtEditPlanMock.mockResolvedValue({ changesText: true, status: 'completed' })
    applyThoughtEditRequestMock.mockResolvedValue({ rawText: 'Buy milk', summary: 'Shortened' })

    const result = await editStoredThought('u1', 't1', 'please shorten and mark done')
    expect(result.ok).toBe(true)
    expect(createThoughtEmbeddingMock).not.toHaveBeenCalled()
    expect(reenrichThoughtMock).not.toHaveBeenCalled()
  })

  it('changes nothing when it is unclear what the request does', async () => {
    const existing = { id: 't1', userId: 'u1', rawText: 'Buy milk', metadata: { status: 'open' }, category: 'task', normalizedText: 'Buy milk', lexicalText: 'buy milk' }
    const db = makeLifecycleEditDb(existing)
    getDbMock.mockReturnValue(db)
    resolveThoughtEditPlanMock.mockRejectedValue(new Error('nothing was changed'))

    await expect(editStoredThought('u1', 't1', 'hm, milk')).rejects.toThrow('nothing was changed')
    expect(applyThoughtEditRequestMock).not.toHaveBeenCalled()
    expect(db.update).not.toHaveBeenCalled()
  })

  it('reports fast-path ingest phases for edits when onProgress is provided', async () => {
    const existing = {
      id: 't1',
      userId: 'u1',
      rawText: 'hello',
      metadata: {},
      category: 'task',
      normalizedText: 'hello',
      lexicalText: 'hello',
    }
    const updated = {
      ...existing,
      rawText: 'make shorter',
      normalizedText: 'make shorter',
      lexicalText: 'make shorter',
    }
    const db = {
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => ({
            limit: vi.fn(async () => [existing]),
          })),
        })),
      })),
      update: vi.fn(() => ({
        set: vi.fn(() => ({
          where: vi.fn(() => ({
            returning: vi.fn(async () => [updated]),
          })),
        })),
      })),
    }
    getDbMock.mockReturnValue(db)

    const phases: string[] = []
    const result = await editStoredThought('u1', 't1', 'make shorter', {
      onProgress: async (e) => {
        if (e.parallel) phases.push(...e.phases)
        else phases.push(e.phase)
      },
    })
    expect(result.ok).toBe(true)
    expect(phases).toEqual(['accounting', 'ontology', 'embedding', 'persist', 'graph'])
    expect(reenrichThoughtMock).toHaveBeenCalledWith(
      'u1',
      't1',
      'make shorter',
      expect.objectContaining({ onProgress: expect.any(Function), thoughtEmbedding: [0.5, 0.5] }),
    )
  })

  it('returns capture result from loadThoughtCaptureResult after text edit', async () => {
    const existing = {
      id: 't1',
      userId: 'u1',
      rawText: 'plain',
      rawTextEncrypted: 'enc:hello',
      normalizedText: 'plain',
      normalizedTextEncrypted: 'enc:hello',
      metadata: null,
      metadataEncrypted: 'enc:{"status":"open"}',
      category: 'task',
      lexicalText: 'hello',
    }
    const updated = {
      ...existing,
      rawText: 'make shorter',
      rawTextEncrypted: 'enc:make shorter',
      normalizedText: 'make shorter',
      normalizedTextEncrypted: 'enc:make shorter',
      lexicalText: 'make shorter',
      metadata: { status: 'open' },
    }
    const db = {
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => ({
            limit: vi.fn(async () => [existing]),
          })),
        })),
      })),
      update: vi.fn(() => ({
        set: vi.fn(() => ({
          where: vi.fn(() => ({
            returning: vi.fn(async () => [updated]),
          })),
        })),
      })),
    }
    getDbMock.mockReturnValue(db)
    loadThoughtCaptureResultMock.mockResolvedValue({
      ...defaultCaptureResult,
      id: 't1',
      normalizedText: 'make shorter',
    })

    const result = await editStoredThought('u1', 't1', 'make shorter')
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.thought.normalizedText).toBe('make shorter')
    }
  })
})

describe('setThoughtLifecycleStatus', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  function lifecycleDb(existing: Record<string, unknown>, childEvents: unknown[] = []) {
    let selectCall = 0
    const selectResults = [[existing], childEvents]
    return {
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => {
            const rows = selectResults[selectCall++] ?? []
            return {
              limit: vi.fn(async () => rows),
              then(
                onFulfilled: (value: unknown) => unknown,
                onRejected?: (error: unknown) => unknown,
              ) {
                return Promise.resolve(rows).then(onFulfilled, onRejected)
              },
            }
          }),
        })),
      })),
      update: vi.fn(() => ({
        set: vi.fn(() => ({
          where: vi.fn(() => ({
            returning: vi.fn(async () => [{ id: existing.id, category: existing.category }]),
          })),
        })),
      })),
    }
  }

  it('returns not_found when thought is missing', async () => {
    getDbMock.mockReturnValue({
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => ({
            limit: vi.fn(async () => []),
          })),
        })),
      })),
    })

    const result = await setThoughtLifecycleStatus('u1', 'missing', 'completed')
    expect(result).toEqual({ ok: false, reason: 'not_found' })
  })

  it('sets completed status and completedAt without LLM or re-embed', async () => {
    const existing = {
      id: 't1',
      userId: 'u1',
      rawText: 'Buy milk',
      metadata: { status: 'open' },
      category: 'task',
      normalizedText: 'Buy milk',
      lexicalText: 'buy milk',
    }
    getDbMock.mockReturnValue(lifecycleDb(existing))
    loadThoughtCaptureResultMock.mockResolvedValue({
      ...defaultCaptureResult,
      id: 't1',
      metadata: { status: 'completed', completedAt: '2026-01-01T00:00:00.000Z' },
    })

    const result = await setThoughtLifecycleStatus('u1', 't1', 'completed')
    expect(result.ok).toBe(true)
    expect(applyThoughtEditRequestMock).not.toHaveBeenCalled()
    expect(createThoughtEmbeddingMock).not.toHaveBeenCalled()
    expect(reenrichThoughtMock).not.toHaveBeenCalled()
    expect(upsertThoughtNodeMock).not.toHaveBeenCalled()
    expect(removeThoughtGraphArtifactsMock).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u1', thoughtId: 't1' }),
    )
    expect(loadThoughtCaptureResultMock).toHaveBeenCalledWith('u1', 't1')
  })

  it('reopens and clears completedAt', async () => {
    const existing = {
      id: 't1',
      userId: 'u1',
      rawText: 'Buy milk',
      metadata: { status: 'completed', completedAt: '2026-01-01T00:00:00.000Z' },
      category: 'task',
      normalizedText: 'Buy milk',
      lexicalText: 'buy milk',
    }
    const db = lifecycleDb(existing)
    getDbMock.mockReturnValue(db)
    loadThoughtCaptureResultMock.mockResolvedValue({
      ...defaultCaptureResult,
      id: 't1',
      metadata: { status: 'open' },
    })

    const result = await setThoughtLifecycleStatus('u1', 't1', 'open')
    expect(result.ok).toBe(true)
    expect(upsertThoughtNodeMock).toHaveBeenCalledWith(
      expect.objectContaining({ id: 't1', userId: 'u1', category: 'task' }),
    )
    expect(removeThoughtGraphArtifactsMock).not.toHaveBeenCalled()
    const updateCall = db.update.mock.results[0]?.value
    const setArg = updateCall?.set.mock.calls[0]?.[0]
    expect(setArg?.metadata?.status).toBe('open')
    expect(setArg?.metadata?.completedAt).toBeUndefined()
  })
})

describe('relinkThoughtGraph', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    reenrichThoughtMock.mockResolvedValue(undefined)
    loadThoughtCaptureResultMock.mockResolvedValue({
      ...defaultCaptureResult,
      id: 't1',
      normalizedText: 'hello',
    })
  })

  it('returns not_found when thought does not exist', async () => {
    const db = {
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => ({
            limit: vi.fn(async () => []),
          })),
        })),
      })),
    }
    getDbMock.mockReturnValue(db)

    const result = await relinkThoughtGraph('u1', 'missing')
    expect(result).toEqual({ ok: false, reason: 'not_found' })
  })

  it('upserts node and awaits reenrichThought', async () => {
    const existing = {
      id: 't1',
      userId: 'u1',
      rawText: 'hello',
      normalizedText: 'hello',
      lexicalText: 'hello',
      category: 'task',
      metadata: {},
    }
    const db = {
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => ({
            limit: vi.fn(async () => [existing]),
          })),
        })),
      })),
    }
    getDbMock.mockReturnValue(db)

    const result = await relinkThoughtGraph('u1', 't1')
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.thought.normalizedText).toBe('hello')
    }
    expect(upsertThoughtNodeMock).toHaveBeenCalledWith(
      expect.objectContaining({ id: 't1', userId: 'u1' }),
    )
    expect(reenrichThoughtMock).toHaveBeenCalledWith('u1', 't1', 'hello', expect.any(Object))
    expect(loadThoughtCaptureResultMock).toHaveBeenCalledWith('u1', 't1')
  })

  it('reports fast-path ingest phases when onProgress is provided', async () => {
    const existing = {
      id: 't1',
      userId: 'u1',
      rawText: 'x',
      normalizedText: 'x',
      lexicalText: 'x',
      category: 'task',
      metadata: {},
    }
    const db = {
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => ({
            limit: vi.fn(async () => [existing]),
          })),
        })),
      })),
    }
    getDbMock.mockReturnValue(db)

    const phases: string[] = []
    await relinkThoughtGraph('u1', 't1', {
      onProgress: async (e) => {
        if (e.parallel) phases.push(...e.phases)
        else phases.push(e.phase)
      },
    })
    expect(phases).toEqual(['accounting', 'graph'])
    expect(reenrichThoughtMock).toHaveBeenCalledWith(
      'u1',
      't1',
      'x',
      expect.objectContaining({ onProgress: expect.any(Function) }),
    )
  })
})

describe('listThoughts', () => {
  function makeListDb(rows: unknown[]) {
    const limitSpy = vi.fn(async () => rows)
    return {
      db: {
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(() => ({
              orderBy: vi.fn(() => ({
                limit: limitSpy,
              })),
            })),
          })),
        })),
      },
      limitSpy,
    }
  }

  it('clamps limit and applies ordering', async () => {
    const { db, limitSpy } = makeListDb([])
    getDbMock.mockReturnValue(db)
    await listThoughts('u1', { limit: 999 })
    expect(limitSpy).toHaveBeenCalledWith(100)
  })

  it('applies cursor branch when cursor is provided', async () => {
    const { db, limitSpy } = makeListDb([])
    getDbMock.mockReturnValue(db)
    await listThoughts('u1', { cursor: { createdAt: new Date('2026-01-01T00:00:00Z'), id: 't1' } })
    expect(limitSpy).toHaveBeenCalledWith(20)
  })

  it('returns decrypted full rows', async () => {
    const createdAt = new Date('2026-06-01T12:00:00.000Z')
    const { db } = makeListDb([
      {
        id: 't1',
        userId: 'u1',
        rawText: 'plain',
        rawTextEncrypted: 'enc:secret raw',
        normalizedText: 'plain',
        normalizedTextEncrypted: 'enc:secret normalized',
        category: 'task',
        metadata: null,
        metadataEncrypted: 'enc:{"status":"open"}',
        createdAt,
        updatedAt: createdAt,
      },
    ])
    getDbMock.mockReturnValue(db)

    const rows = await listThoughts('u1')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toEqual(
      expect.objectContaining({
        id: 't1',
        rawText: 'secret raw',
        normalizedText: 'secret normalized',
        metadata: { status: 'open' },
      }),
    )
  })

  it('returns plain snippet rows without encrypted ciphertext', async () => {
    const createdAt = new Date('2026-06-01T12:00:00.000Z')
    const { db } = makeListDb([
      {
        id: 't1',
        normalizedText: 'plain snippet',
        category: 'task',
        createdAt,
      },
    ])
    getDbMock.mockReturnValue(db)

    const rows = await listThoughts('u1', { fields: 'snippet', limit: 3 })
    expect(rows).toEqual([
      expect.objectContaining({
        id: 't1',
        normalizedText: 'plain snippet',
      }),
    ])
  })

  it('returns decrypted snippet rows when fields is snippet', async () => {
    const createdAt = new Date('2026-06-01T12:00:00.000Z')
    const { db, limitSpy } = makeListDb([
      {
        id: 't1',
        normalizedText: 'plain',
        normalizedTextEncrypted: 'enc:snippet text',
        category: 'task',
        createdAt,
      },
    ])
    getDbMock.mockReturnValue(db)

    const rows = await listThoughts('u1', {
      fields: 'snippet',
      limit: 5,
      cursor: { createdAt, id: 't0' },
    })

    expect(limitSpy).toHaveBeenCalledWith(5)
    expect(rows).toEqual([
      expect.objectContaining({
        id: 't1',
        normalizedText: 'snippet text',
      }),
    ])
  })

  it('passes authorFilter to the query when provided', async () => {
    const whereSpy = vi.fn(() => ({
      orderBy: vi.fn(() => ({
        limit: vi.fn(async () => []),
      })),
    }))
    getDbMock.mockReturnValue({
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: whereSpy,
        })),
      })),
    })
    await listThoughts('u1', { authorFilter: 'agent' })
    expect(whereSpy).toHaveBeenCalled()
  })
})
