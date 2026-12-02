import { describe, expect, it } from 'vitest'
import { RunningChatTurns } from './running-turns'

describe('RunningChatTurns (wish 7cab338c: a chat turn runs on without its browser)', () => {
  it('reports a session as running from start until its turn ends', () => {
    const turns = new RunningChatTurns()
    const steps: Array<{ content: string; metadata: Record<string, unknown> }> = []
    const end = turns.start({ sessionId: 's1', userId: 'u1', steps })
    expect(turns.running('u1', 's1')).toBe(true)
    expect(turns.runningSessions('u1')).toEqual(new Set(['s1']))
    end()
    expect(turns.running('u1', 's1')).toBe(false)
    expect(turns.runningSessions('u1')).toEqual(new Set())
  })

  it('shows only the person their own running sessions', () => {
    const turns = new RunningChatTurns()
    turns.start({ sessionId: 's1', userId: 'u1', steps: [] })
    expect(turns.running('u2', 's1')).toBe(false)
    expect(turns.runningSessions('u2')).toEqual(new Set())
    expect(turns.liveSteps('u2', 's1')).toEqual([])
  })

  it('gives the steps so far as stored assistant rows, live (same array the turn writes to)', () => {
    const turns = new RunningChatTurns()
    const steps: Array<{ content: string; metadata: Record<string, unknown> }> = []
    turns.start({ sessionId: 's1', userId: 'u1', steps })
    steps.push({ content: 'q', metadata: { variant: 'tool_preview', tool: 'drive.list' } })
    expect(turns.liveSteps('u1', 's1')).toEqual([
      {
        id: 'live-s1-0',
        role: 'assistant',
        content: 'q',
        metadata: { variant: 'tool_preview', tool: 'drive.list' },
      },
    ])
  })

  it('a second turn of the same session keeps it running until both ended', () => {
    const turns = new RunningChatTurns()
    const endA = turns.start({ sessionId: 's1', userId: 'u1', steps: [] })
    const endB = turns.start({ sessionId: 's1', userId: 'u1', steps: [] })
    endA()
    expect(turns.running('u1', 's1')).toBe(true)
    endB()
    expect(turns.running('u1', 's1')).toBe(false)
  })
})
