import { llmChatCompletion, type ChatMessage } from '$lib/server/llm/llm-client'
import { extractChatContent } from '$lib/server/ontology/llm-json'

export type AppliedThoughtEdit = {
  rawText: string
  /** Short description of what changed (for chat traceability). */
  summary: string
}

function parseAppliedEditJson(text: string): AppliedThoughtEdit {
  let trimmed = text.trim()
  const fence = trimmed.match(/^```(?:json)?\s*\n?([\s\S]*?)```\s*$/)
  if (fence) trimmed = fence[1].trim()

  const parsed = JSON.parse(trimmed) as Record<string, unknown>
  const rawText = typeof parsed.rawText === 'string' ? parsed.rawText.trim() : ''
  if (!rawText) {
    throw new Error('LLM edit response missing non-empty rawText')
  }

  const summary =
    typeof parsed.summary === 'string' && parsed.summary.trim()
      ? parsed.summary.trim()
      : 'Thought updated.'

  return { rawText, summary }
}

/**
 * Writes the thought's new text from a change request in plain words. It only writes: whether the
 * request also completes, reopens or archives the thought is decided before, by the decision model
 * (thought-edit-intent.ts), and a request that only does that never comes here.
 */
export async function applyThoughtEditRequest(input: {
  userId: string
  existingRawText: string
  editRequest: string
}): Promise<AppliedThoughtEdit> {
  const editRequest = input.editRequest.trim()
  if (!editRequest) {
    throw new Error('editRequest is required')
  }

  console.info('[capture.edit.llm] request', {
    userId: input.userId,
    editRequestChars: editRequest.length,
    existingRawLen: input.existingRawText.length,
  })

  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: [
        'You apply a natural-language edit to the text of a stored personal thought.',
        'Return JSON only:',
        '{ "rawText": "<full updated thought body>", "summary": "<one sentence: what changed>" }',
        'Rules:',
        '- rawText must be the complete updated thought, not the edit instruction alone.',
        '- Change only the text. If the request also says the thought is done, open again, archived or deleted, that is handled elsewhere: never write it into the text.',
        '- Do not invent facts beyond the edit request.',
        '- summary must name the concrete change to the text (e.g. fixed typo, shortened).',
      ].join('\n'),
    },
    {
      role: 'user',
      content: [`Current text:\n${input.existingRawText}`, `Edit request: ${editRequest}`].join('\n\n'),
    },
  ]

  const response = await llmChatCompletion({
    contentOrigin: 'memory',
    userId: input.userId,
    messages,
    temperature: 0,
    task: 'memory.apply_thought_edit',
  })

  const content = extractChatContent(response)
  try {
    const parsed = parseAppliedEditJson(content)
    console.info('[capture.edit.llm] parsed', {
      userId: input.userId,
      summaryChars: parsed.summary.length,
      rawTextLen: parsed.rawText.length,
      textUnchanged: parsed.rawText === input.existingRawText,
    })
    return parsed
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[capture.edit.llm] parse failed', {
      userId: input.userId,
      message,
      responseChars: content.length,
    })
    throw new Error(`Failed to parse thought edit LLM response: ${message}`, { cause: err })
  }
}
