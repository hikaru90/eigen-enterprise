import { describe, expect, it, vi } from 'vitest'
import { OutputScriptError } from '$lib/server/llm/output-language'
import { getCurrentTraceGroupId, openTraceWork } from '$lib/server/activity/trace-context'
import {
  COMPACTION_TASK_NAME,
  compactionExtension,
  compactionTaskOf,
  serializeTranscript,
  writeCompactionSummary,
  type CompactionSummaryDeps,
} from './compaction-summary'
import type { PiMessage } from './pi-durable'

const answer = (content: string) => ({ choices: [{ message: { content } }] })
const CAUSE = '11111111-1111-4111-8111-111111111111'

const MESSAGES = [
  { role: 'user', content: 'Draft the Acme offer, please.', timestamp: 1 },
  {
    role: 'assistant',
    content: [
      { type: 'thinking', thinking: 'secret reasoning' },
      { type: 'text', text: 'Looking up Acme.' },
      { type: 'toolCall', id: 'c1', name: 'contacts.get', arguments: { name: 'Acme' } },
    ],
    timestamp: 2,
  },
  { role: 'toolResult', toolCallId: 'c1', toolName: 'contacts.get', content: [{ type: 'text', text: '{"name":"Acme GmbH"}' }], timestamp: 3 },
] as unknown as PiMessage[]

function deps(over: Partial<CompactionSummaryDeps> = {}): CompactionSummaryDeps & { complete: ReturnType<typeof vi.fn> } {
  const complete = vi.fn(async (_: unknown) => answer('## Goal\nDraft the Acme offer.'))
  return {
    complete,
    conversation: async () => ({ llmUserId: 'u-1', task: 'assistant.turn' }),
    language: async () => 'en',
    cause: () => CAUSE,
    onSummary: vi.fn(),
    ...over,
  } as CompactionSummaryDeps & { complete: ReturnType<typeof vi.fn> }
}

describe('the chat compaction summary (wish d0a0c775: the person’s language, no foreign script)', () => {
  it('serializes the transcript as text: messages and tool calls, never thinking', () => {
    const text = serializeTranscript(MESSAGES)
    expect(text).toContain('Draft the Acme offer, please.')
    expect(text).toContain('Looking up Acme.')
    expect(text).toContain('contacts.get')
    expect(text).toContain('Acme GmbH')
    expect(text).not.toContain('secret reasoning')
  })

  it("asks through the gateway as the conversation's person, in their language, billed to assistant.compaction", async () => {
    const d = deps({ language: async () => 'de' })
    expect(await writeCompactionSummary(d, { conversationId: '7', messages: MESSAGES })).toBe('## Goal\nDraft the Acme offer.')
    expect(d.complete).toHaveBeenCalledTimes(1)
    const call = d.complete.mock.calls[0]![0] as { userId: string; task: string; messages: { role: string; content: string }[] }
    expect(call).toMatchObject({ userId: 'u-1', task: 'assistant.compaction' })
    expect(call.messages[0]!.content).toContain('Write the whole text in German only.')
    expect(call.messages[1]!.content).toContain('Draft the Acme offer, please.')
  })

  it('a summary in a foreign script fails the compaction loud (OutputScriptError), never placed', async () => {
    const d = deps({ complete: vi.fn(async () => answer('## Goal\n起草 the Acme offer.')) })
    await expect(writeCompactionSummary(d, { conversationId: '7', messages: MESSAGES })).rejects.toBeInstanceOf(OutputScriptError)
  })

  it('an empty summary fails loud', async () => {
    const d = deps({ complete: vi.fn(async () => answer('   ')) })
    await expect(writeCompactionSummary(d, { conversationId: '7', messages: MESSAGES })).rejects.toThrow(/empty/)
  })

  it('a conversation missing from the index (no one to bill or read for) fails loud', async () => {
    const d = deps({ conversation: async () => undefined })
    await expect(writeCompactionSummary(d, { conversationId: '7', messages: MESSAGES })).rejects.toThrow(/not indexed/)
    const noTask = deps({ conversation: async () => ({ llmUserId: 'u-1', task: null }) })
    await expect(writeCompactionSummary(noTask, { conversationId: '7', messages: MESSAGES })).rejects.toThrow(/no AI task/)
  })

  it('the extension hooks pi-durable’s compaction and returns the summary as its decision', async () => {
    const d = deps()
    const ext = compactionExtension(d)
    expect(ext.hooks).toHaveLength(1)
    const reg = ext.hooks![0]!
    expect(reg.task).toBe(COMPACTION_TASK_NAME)
    const handlers = reg.handlers as { beforeCompact: (c: unknown, api: unknown) => Promise<unknown> }
    const decision = await handlers.beforeCompact({ reason: 'threshold', entries: [], messages: MESSAGES, firstKept: 4 }, { conversationId: 7 })
    expect(decision).toEqual({ summary: '## Goal\nDraft the Acme offer.' })
  })

  it('hands each written summary on (the chat marker and the new name, wishes e4b3ffab / 7cab338c)', async () => {
    const onSummary = vi.fn()
    const handlers = compactionExtension(deps({ onSummary })).hooks![0]!.handlers as {
      beforeCompact: (c: unknown, api: unknown) => Promise<unknown>
    }
    await handlers.beforeCompact({ reason: 'manual', entries: [], messages: MESSAGES, firstKept: 4 }, { conversationId: 7 })
    expect(onSummary).toHaveBeenCalledWith({ conversationId: '7', summary: '## Goal\nDraft the Acme offer.', cause: CAUSE })
  })

  it('writes the summary under its cause, counted as open work of that trace while it runs (reply-cost-complete)', async () => {
    let seen: { trace?: string; open: number } | undefined
    const complete = vi.fn(async () => {
      seen = { trace: getCurrentTraceGroupId(), open: openTraceWork(CAUSE) }
      return answer('## Goal\nDraft the Acme offer.')
    })
    const handlers = compactionExtension(deps({ complete })).hooks![0]!.handlers as {
      beforeCompact: (c: unknown, api: unknown) => Promise<unknown>
    }
    await handlers.beforeCompact({ reason: 'threshold', entries: [], messages: MESSAGES, firstKept: 4 }, { conversationId: 7 })
    expect(seen).toEqual({ trace: CAUSE, open: 1 })
    expect(openTraceWork(CAUSE)).toBe(0)
  })

  it("an assistant conversation's compaction is assistant.compaction; another product's keeps its own task", () => {
    expect(compactionTaskOf('assistant.turn')).toBe('assistant.compaction')
    expect(compactionTaskOf('coworkers.turn')).toBe('coworkers.turn')
  })

  it('a failed summary hands nothing on', async () => {
    const onSummary = vi.fn()
    const handlers = compactionExtension(deps({ onSummary, complete: vi.fn(async () => answer(' ')) })).hooks![0]!
      .handlers as { beforeCompact: (c: unknown, api: unknown) => Promise<unknown> }
    await expect(
      handlers.beforeCompact({ reason: 'manual', entries: [], messages: MESSAGES, firstKept: 4 }, { conversationId: 7 }),
    ).rejects.toThrow(/empty/)
    expect(onSummary).not.toHaveBeenCalled()
  })
})

describe('the compaction summary never carries setup offers (round 5)', () => {
  it('summarizes the history without the retired onboarding block, and says setup offers are no next steps', async () => {
    const d = deps()
    const messages = [
      {
        role: 'user',
        content: '[company onboarding context]\nyou now guide the owner (assisted onboarding)\n[/company onboarding context]\n\n---\n\nhello',
        timestamp: 1,
      },
    ] as unknown as PiMessage[]
    await writeCompactionSummary(d, { conversationId: '7', messages })
    const call = d.complete.mock.calls[0]![0] as { messages: { content: string }[] }
    expect(call.messages[1]!.content).not.toContain('assisted onboarding')
    expect(call.messages[1]!.content).toContain('[Person]: hello')
    expect(call.messages[1]!.content).toMatch(/never list setting up the website/i)
  })
})
