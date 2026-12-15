import { describe, expect, it } from 'vitest'
import { canCompleteProject, completeIsProminent } from './project-complete'

describe('Complete project button', () => {
  it('is offered on an own active or someday project, never on a colleague’s or a completed one', () => {
    expect(canCompleteProject({ status: 'active', openTaskCount: 3, taskCount: 3 }, true)).toBe(true)
    expect(canCompleteProject({ status: 'someday', openTaskCount: 0, taskCount: 0 }, true)).toBe(true)
    expect(canCompleteProject({ status: 'active', openTaskCount: 0, taskCount: 2 }, false)).toBe(false)
    expect(canCompleteProject({ status: 'completed', openTaskCount: 0, taskCount: 2 }, true)).toBe(false)
  })

  it('is prominent only once every step is done', () => {
    expect(completeIsProminent({ status: 'active', openTaskCount: 0, taskCount: 4 })).toBe(true)
    expect(completeIsProminent({ status: 'active', openTaskCount: 1, taskCount: 4 })).toBe(false)
    expect(completeIsProminent({ status: 'active', openTaskCount: 0, taskCount: 0 })).toBe(false)
    expect(completeIsProminent({ status: 'completed', openTaskCount: 0, taskCount: 4 })).toBe(false)
  })
})
