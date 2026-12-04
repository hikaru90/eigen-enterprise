import { describe, expect, it } from 'vitest'
import { createUploadSlots, DEFAULT_UPLOAD_CONCURRENCY, resolveUploadConcurrency } from './upload-stream'

describe('DRIVE_UPLOAD_CONCURRENCY (incident 2026-12-03, step 7)', () => {
  it('defaults to 4 and reads a positive whole number', () => {
    expect(DEFAULT_UPLOAD_CONCURRENCY).toBe(4)
    expect(resolveUploadConcurrency({})).toBe(4)
    expect(resolveUploadConcurrency({ DRIVE_UPLOAD_CONCURRENCY: ' ' })).toBe(4)
    expect(resolveUploadConcurrency({ DRIVE_UPLOAD_CONCURRENCY: '12' })).toBe(12)
  })

  it('throws on anything else, naming the value', () => {
    for (const bad of ['0', '-1', '2.5', 'four', '4 uploads', '1e3'])
      expect(() => resolveUploadConcurrency({ DRIVE_UPLOAD_CONCURRENCY: bad })).toThrow(
        `DRIVE_UPLOAD_CONCURRENCY must be a positive whole number of uploads, got "${bad}"`,
      )
  })
})

describe('upload slots', () => {
  it('hands out at most `max` at once; a release frees one, and releasing twice frees only one', () => {
    const slots = createUploadSlots(2)
    const a = slots.take()!
    const b = slots.take()!
    expect(slots.take()).toBeNull()
    a()
    a()
    expect(slots.inUse()).toBe(1)
    const c = slots.take()
    expect(c).not.toBeNull()
    expect(slots.take()).toBeNull()
    b()
    c!()
    expect(slots.inUse()).toBe(0)
  })
})
