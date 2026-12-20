import { describe, expect, it } from 'vitest'
import { activityKindForEvent, activityKindForTool, busyStep } from './brain-activity'

describe('brain activity (the Ask pill step line)', () => {
  it('names a step per stream event, structurally', () => {
    expect(activityKindForEvent({ type: 'thinking', content: '…' })).toBe('thinking')
    expect(activityKindForEvent({ type: 'tool.preview', stepId: 's', tool: 'brain.search', inputSummary: null })).toBe('searching')
    expect(activityKindForEvent({ type: 'tool.preview', stepId: 's', tool: 'drive.read', inputSummary: null })).toBe('reading')
    expect(activityKindForEvent({ type: 'tool.preview', stepId: 's', tool: 'ee', inputSummary: 'command: help' })).toBe('cli')
    expect(activityKindForEvent({ type: 'tool_call', tool: 'memory.capture_thought', arguments: {} })).toBe('remembering')
    expect(activityKindForEvent({ type: 'tool_call', tool: 'email.mail_send', arguments: {} })).toBe('working')
    expect(
      activityKindForEvent({ type: 'tool.finished', stepId: 's', tool: 'drive.read', failed: false, resultSummary: null }),
    ).toBe('reading')
    expect(activityKindForEvent({ type: 'message_delta', content: 'Hi' })).toBe('writing')
    expect(activityKindForEvent({ type: 'approval.required', tool: 'email.mail_send', approvalId: 'a' })).toBe('waiting')
    expect(activityKindForEvent({ type: 'memory.saved', source: 'brain', gist: null })).toBe('remembering')
    expect(activityKindForEvent({ type: 'agent_progress', label: 'x' })).toBeNull()
  })

  it('treats an unknown tool as working, never guessing from its name', () => {
    expect(activityKindForTool('calendar.search_like_thing')).toBe('working')
  })

  it('names the current step while busy, thinking until the first', () => {
    expect(busyStep(null)).toBe('thinking')
    expect(busyStep({ kind: 'searching', at: 0 })).toBe('searching')
    expect(busyStep({ kind: 'error', at: 0 })).toBe('thinking')
  })
})
