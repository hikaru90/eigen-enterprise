import { describe, expect, it } from 'vitest'
import { brainErrorMessage } from './error-message'

describe('brainErrorMessage', () => {
  it('is the message of an error without a cause', () => {
    expect(brainErrorMessage(new Error('the model returned no content'))).toBe('the model returned no content')
    expect(brainErrorMessage('plain')).toBe('plain')
  })

  // Live, 2026-12-03: a failed brain_content insert recorded only drizzle's query text, cut off
  // before Postgres's reason.
  it("puts Postgres's reason first, with code and detail, and shortens the outer query text", () => {
    const pg = Object.assign(new Error('value too long'), { code: '22001', detail: 'row 3' })
    const outer = new Error(`Failed query: insert into "brain_content" ${'x'.repeat(5000)}`, { cause: pg })
    const m = brainErrorMessage(outer)
    expect(m.startsWith('value too long (code 22001; row 3) ← Failed query: insert into "brain_content"')).toBe(true)
    expect(m.length).toBeLessThan(400)
  })
})
