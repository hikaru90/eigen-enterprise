import { describe, expect, it, vi } from 'vitest'
import { createDateTools } from './date-tools'
import type { ToolContext } from './types'

const parse = vi.fn(async () => ({ day: '2026-12-25', time: null }))
const [tool] = createDateTools({ port: { parse } })
const ctx = { principal: { id: 'u1' } } as unknown as ToolContext

describe('dates.parse', () => {
  it('hands the words to the port', async () => {
    expect(await tool!.handler(ctx, { text: ' Christmas ', time_zone: 'Europe/Berlin' })).toEqual({ day: '2026-12-25', time: null })
    expect(parse).toHaveBeenCalledWith(ctx, { text: 'Christmas', timeZone: 'Europe/Berlin', withTime: false })
  })
  it('refuses empty words and a made-up time zone', () => {
    expect(tool!.inputSchema.safeParse({ text: ' ', time_zone: 'Europe/Berlin' }).success).toBe(false)
    expect(tool!.inputSchema.safeParse({ text: 'x', time_zone: 'Mars/Base' }).success).toBe(false)
  })
})
