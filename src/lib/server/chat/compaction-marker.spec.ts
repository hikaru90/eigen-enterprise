import { describe, expect, it } from 'vitest'
import { COMPACTION_MARKER_VARIANT, compactionMarkerValues } from './compaction-marker'
import { buildAgentHistoryFromSessionMessages } from './session-history-for-agent'

describe('the "Earlier messages summarized" chat marker (wish e4b3ffab)', () => {
  it('is a quiet assistant row tagged with its own variant, in the chat of the conversation', () => {
    const row = compactionMarkerValues({ sessionId: 's-1', userId: 'u-1' })
    expect(row).toEqual({
      sessionId: 's-1',
      userId: 'u-1',
      role: 'assistant',
      content: 'Earlier messages summarized',
      metadata: { variant: COMPACTION_MARKER_VARIANT },
    })
  })

  it('never reaches the model as a reply', () => {
    const history = buildAgentHistoryFromSessionMessages([
      { id: '1', role: 'user', content: 'hi', metadata: {} },
      {
        id: '2',
        role: 'assistant',
        content: 'Earlier messages summarized',
        metadata: { variant: COMPACTION_MARKER_VARIANT },
      },
    ] as never)
    expect(history).toEqual([{ role: 'user', content: 'hi' }])
  })
})
