import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { ToolDescriptor } from '$lib/kernel/types'
import { REMINDER_TOOL, routeHintBlock, TASK_TOOL } from './route-hint'

const reminder = {
  name: REMINDER_TOOL,
  module: 'memory',
  summary: 'Create a recurring reminder for the person you work for.',
  auditClass: 'mutate',
  inputSchema: z.object({ title: z.string().min(1), weekdays: z.array(z.number().int()), time: z.string() }).strict(),
  permission: { roles: ['member'] },
  handler: async () => ({}),
} as unknown as ToolDescriptor

const registry = (name: string) => (name === REMINDER_TOOL ? reminder : undefined)

describe('routeHintBlock (the one door’s route, for the turn it opened)', () => {
  it('a reminder: the route, the reminder tool’s name and input schema, and what to do', () => {
    const block = routeHintBlock('reminder', registry)
    const [route, help, todo] = block.split('\n')
    expect(route).toBe('[the one door routed this as a reminder]')
    expect(help).toContain(`${REMINDER_TOOL} (ee tool help): `)
    const schema = JSON.parse(help!.slice(help!.indexOf('{')))
    expect(schema).toMatchObject({
      name: REMINDER_TOOL,
      description: 'Create a recurring reminder for the person you work for.',
      inputSchema: { type: 'object', required: ['title', 'weekdays', 'time'] },
    })
    expect(todo).toContain('via ee')
    expect(todo).toContain(`file it as a task with ${TASK_TOOL} instead, or ask`)
  })

  it('a question needs no hint', () => {
    expect(routeHintBlock('question', registry)).toBe('')
  })

  it('a reminder without the reminder tool fails loud', () => {
    expect(() => routeHintBlock('reminder', () => undefined)).toThrow(REMINDER_TOOL)
  })
})
