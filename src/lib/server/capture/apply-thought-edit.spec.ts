import { beforeEach, describe, expect, it, vi } from 'vitest'
import { applyThoughtEditRequest } from './apply-thought-edit'

const { llmChatCompletionMock } = vi.hoisted(() => ({
  llmChatCompletionMock: vi.fn(),
}))

vi.mock('$lib/server/llm/llm-client', () => ({
  llmChatCompletion: llmChatCompletionMock,
}))

function mockLlmContent(content: string) {
  llmChatCompletionMock.mockResolvedValue({
    choices: [{ message: { content } }],
  })
}

const edit = (editRequest = 'change to oat milk') =>
  applyThoughtEditRequest({ userId: 'u1', existingRawText: 'Buy milk', editRequest })

describe('applyThoughtEditRequest', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('throws when edit request is empty', async () => {
    await expect(edit('   ')).rejects.toThrow('editRequest is required')
    expect(llmChatCompletionMock).not.toHaveBeenCalled()
  })

  it('returns the text and summary the LLM wrote', async () => {
    mockLlmContent(JSON.stringify({ rawText: 'Buy oat milk', summary: 'Changed milk to oat milk.' }))
    expect(await edit()).toEqual({ rawText: 'Buy oat milk', summary: 'Changed milk to oat milk.' })
  })

  it('only writes: a status the LLM volunteers is not taken, and none is asked for', async () => {
    mockLlmContent(JSON.stringify({ rawText: 'Buy oat milk', status: 'archived', summary: 'Changed milk.' }))
    expect(await edit()).toEqual({ rawText: 'Buy oat milk', summary: 'Changed milk.' })
    const system = llmChatCompletionMock.mock.calls[0]![0].messages[0].content as string
    expect(system).not.toContain('"status"')
  })

  it('parses fenced JSON from the LLM response', async () => {
    mockLlmContent('```json\n' + JSON.stringify({ rawText: 'Buy oat milk', summary: 'Reworded.' }) + '\n```')
    expect((await edit()).rawText).toBe('Buy oat milk')
  })

  it('uses default summary when LLM omits summary', async () => {
    mockLlmContent(JSON.stringify({ rawText: 'Buy oat milk' }))
    expect((await edit()).summary).toBe('Thought updated.')
  })

  it.each([
    ['omits rawText', JSON.stringify({ summary: 'Changed.' })],
    ['returns an empty rawText', JSON.stringify({ rawText: '   ', summary: 'Cleared text.' })],
    ['returns no JSON', 'not json'],
  ])('fails loud when the LLM %s', async (_what, content) => {
    mockLlmContent(content)
    await expect(edit()).rejects.toThrow('Failed to parse thought edit LLM response')
  })

  it('wraps non-Error parse failures with a string message', async () => {
    mockLlmContent('{"rawText":"Buy oat milk","summary":"ok"}')
    const parseSpy = vi.spyOn(JSON, 'parse').mockImplementationOnce(() => {
      throw 'bad json'
    })
    await expect(edit()).rejects.toThrow('Failed to parse thought edit LLM response: bad json')
    parseSpy.mockRestore()
  })
})
