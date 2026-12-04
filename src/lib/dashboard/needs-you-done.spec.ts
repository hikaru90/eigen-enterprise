import { describe, expect, it } from 'vitest'
import { doneKey, moduleNoticeId, withoutDone } from './needs-you-done'

describe('withoutDone (wish 10323d4d)', () => {
  const lists = {
    approvals: [{ id: 'a1', text: 'x' }, { id: 'a2', text: 'y' }],
    decisionQuestions: [{ id: 'd1' }],
    questionsForMe: [{ id: 'q1' }, { id: 'q2' }],
    moduleNotices: [
      { kind: 'module_failed' as const, moduleId: 'm', since: '2026-12-01' },
      { kind: 'module_deploy_needs_admin' as const, moduleId: 'm', commit: 'abc' },
      { kind: 'module_sharing' as const },
    ],
  }

  it('hides exactly the ticked-off items, per kind', () => {
    const done = new Set([doneKey('approval', 'a1'), doneKey('question', 'q2'), doneKey('decision', 'd1'), doneKey('module', 'failed/m/2026-12-01')])
    const out = withoutDone(lists, done)
    expect(out.approvals.map((a) => a.id)).toEqual(['a2'])
    expect(out.decisionQuestions).toEqual([])
    expect(out.questionsForMe.map((q) => q.id)).toEqual(['q1'])
    expect(out.moduleNotices.map((n) => n.kind)).toEqual(['module_deploy_needs_admin', 'module_sharing'])
  })

  it('does not mix kinds: an approval id ticked off does not hide a question with the same id', () => {
    const out = withoutDone({ ...lists, questionsForMe: [{ id: 'a1' }] }, new Set([doneKey('approval', 'a1')]))
    expect(out.questionsForMe).toEqual([{ id: 'a1' }])
  })

  it('a new failure of the same module comes back', () => {
    expect(moduleNoticeId({ kind: 'module_failed', moduleId: 'm', since: 's1' })).not.toBe(moduleNoticeId({ kind: 'module_failed', moduleId: 'm', since: 's2' }))
  })
})
