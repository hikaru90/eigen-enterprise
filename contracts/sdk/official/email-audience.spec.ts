import type { OfficialModuleContext } from './module'
import { describe, expect, it } from 'vitest'
import { emailAudienceOf, type EmailAudienceContact, type EmailAudienceCursor, type WithEmailAudience } from './email-audience'
import { memoryEmailAudience } from './test-kernel'

const ctxWith = (host?: WithEmailAudience['emailAudience']) =>
  ({ moduleId: 'crm', ...(host ? { emailAudience: host } : {}) }) as unknown as OfficialModuleContext

const L1 = '00000000-0000-4000-8000-000000000001'
const L2 = '00000000-0000-4000-8000-000000000002'

describe('emailAudienceOf(ctx) (coreApi 1.10.0: Email’s audience, read-only)', () => {
  it('fails loud without a host', () => {
    expect(() => emailAudienceOf(ctxWith())).toThrow(/no email audience/)
  })

  it('lists by name with their size; changedSince pages by (updatedAt, id), microseconds and ties included', async () => {
    const host = memoryEmailAudience({
      lists: [
        { id: L2, name: 'Newsletter' },
        { id: L1, name: 'Beta' },
      ],
    })
    const audience = emailAudienceOf(ctxWith(host))
    const at = (id: string, updatedAt: string, listId = L2) =>
      host.put({ id, listId, email: ` ${id}@Acme.test `, firstName: null, lastName: null, status: 'subscribed', updatedAt })
    at('c', '2026-12-01T10:00:00.123402Z')
    at('a', '2026-12-01T10:00:00.123401Z')
    at('b', '2026-12-01T10:00:00.123402Z')
    at('d', '2026-12-01T10:00:00.124Z')
    at('x', '2026-12-01T09:00:00Z', L1)
    expect(await audience.lists()).toEqual([
      { id: L1, name: 'Beta', contacts: 1 },
      { id: L2, name: 'Newsletter', contacts: 4 },
    ])
    const seen: EmailAudienceContact[] = []
    let cursor: EmailAudienceCursor | null = null
    for (;;) {
      const page = await audience.changedSince([L2], cursor, 1)
      if (page.length === 0) break
      seen.push(...page)
      cursor = { updatedAt: page[0]!.updatedAt, id: page[0]!.id }
    }
    expect(seen.map((c) => c.id)).toEqual(['a', 'b', 'c', 'd'])
    expect(seen[0]!.email).toBe('a@acme.test')
    // A change moves the contact after the cursor.
    const { updatedAt: _was, ...first } = seen[0]!
    host.put({ ...first, lastName: 'Lovelace' })
    expect((await audience.changedSince([L2], cursor, 500)).map((c) => [c.id, c.lastName])).toEqual([['a', 'Lovelace']])
  })

  it('no lists, unknown lists, and a limit outside 1–500', async () => {
    const audience = emailAudienceOf(ctxWith(memoryEmailAudience({ lists: [{ id: L1, name: 'Beta' }] })))
    expect(await audience.changedSince([], null, 10)).toEqual([])
    expect(await audience.changedSince([L2], null, 10)).toEqual([])
    await expect(audience.changedSince([L1], null, 0)).rejects.toThrow(RangeError)
    await expect(audience.changedSince([L1], null, 501)).rejects.toThrow(RangeError)
  })
})
