import { describe, expect, it, vi } from 'vitest'
import { OutputScriptError } from '$lib/server/llm/output-language'
import { InMemoryDurableConversationIndex } from './conversation-index'
import { nameConversation, writeConversationTitle, type ConversationTitleDeps } from './conversation-title'

const answer = (content: string) => ({ choices: [{ message: { content } }] })

function deps(content = 'Acme offer draft'): ConversationTitleDeps & { complete: ReturnType<typeof vi.fn> } {
  const complete = vi.fn(async (_: unknown) => answer(content))
  return { complete, language: async () => 'en' } as ConversationTitleDeps & { complete: ReturnType<typeof vi.fn> }
}

async function indexedChat() {
  const index = new InMemoryDurableConversationIndex()
  const row = await index.recordConversation({
    conversationKey: 'agent:s-1',
    agentId: 'agent',
    llmUserId: 'u-1',
    task: 'assistant.chat' as never,
    piConversationId: '7',
    providerSessionId: 'p-1',
  })
  return { index, row }
}

describe('conversation names (wish 7cab338c: sessions are named after what they contain)', () => {
  it("asks the gateway as the conversation's person, in their language, under the conversation's task", async () => {
    const d = deps()
    const title = await writeConversationTitle(d, {
      llmUserId: 'u-1',
      task: 'assistant.chat' as never,
      source: { kind: 'exchange', person: 'Draft the Acme offer', reply: 'Here is a draft…' },
    })
    expect(title).toBe('Acme offer draft')
    const call = d.complete.mock.calls[0]![0] as { userId: string; task: string; messages: { content: string }[] }
    expect(call).toMatchObject({ userId: 'u-1', task: 'assistant.chat' })
    expect(call.messages[1]!.content).toContain('Draft the Acme offer')
  })

  it('names from the compaction summary after a compaction', async () => {
    const d = deps()
    await writeConversationTitle(d, {
      llmUserId: 'u-1',
      task: 'assistant.chat' as never,
      source: { kind: 'summary', summary: '## Goal\nShip the Q3 budget' },
    })
    const call = d.complete.mock.calls[0]![0] as { messages: { content: string }[] }
    expect(call.messages[1]!.content).toContain('Ship the Q3 budget')
  })

  it('takes the first line, without wrapping quotes, at most 120 characters', async () => {
    const d = deps(`"${'x'.repeat(200)}"\nsecond line`)
    const title = await writeConversationTitle(d, {
      llmUserId: 'u-1',
      task: 'assistant.chat' as never,
      source: { kind: 'summary', summary: 's' },
    })
    expect(title).toBe('x'.repeat(120))
  })

  it('an empty answer fails loud', async () => {
    await expect(
      writeConversationTitle(deps('  '), { llmUserId: 'u-1', task: 'assistant.chat' as never, source: { kind: 'summary', summary: 's' } }),
    ).rejects.toThrow(/empty/)
  })

  it('a name in a foreign script fails loud', async () => {
    await expect(
      writeConversationTitle(deps('起草 offer'), { llmUserId: 'u-1', task: 'assistant.chat' as never, source: { kind: 'summary', summary: 's' } }),
    ).rejects.toBeInstanceOf(OutputScriptError)
  })

  it('stores the name as the model-written title', async () => {
    const { index, row } = await indexedChat()
    expect(await nameConversation({ ...deps(), index }, row, { kind: 'summary', summary: 's' })).toBe('named')
    expect((await index.resolveByConversationKey('agent:s-1'))!.aiTitle).toBe('Acme offer draft')
  })

  it('never overwrites a name the person gave, and makes no model call for it', async () => {
    const { index, row } = await indexedChat()
    await index.setUserTitle(row.id, 'My own name')
    const d = deps()
    const fresh = (await index.resolveByConversationKey('agent:s-1'))!
    expect(await nameConversation({ ...d, index }, fresh, { kind: 'summary', summary: 's' })).toBe('kept_own_name')
    expect(d.complete).not.toHaveBeenCalled()
    expect((await index.resolveByConversationKey('agent:s-1'))!.aiTitle).toBeNull()
  })

  it("bills the name to its own task (assistant.title), not the conversation's (reply-cost-complete)", async () => {
    const { index, row } = await indexedChat()
    const d = deps()
    await nameConversation({ ...d, index }, row, { kind: 'summary', summary: 's' })
    const call = d.complete.mock.calls[0]![0] as { task: string }
    expect(call.task).toBe('assistant.title')
  })
})
