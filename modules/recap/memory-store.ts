import type { ClaimInput, RecapDelivery, RecapStore } from './types'
import { MAX_ATTEMPTS } from './types'

/** An in-memory RecapStore with the db store's semantics (specs). */
export class InMemoryRecapStore implements RecapStore {
  readonly choices = new Map<string, boolean>()
  company: string | null = null
  readonly rows: RecapDelivery[] = []
  private seq = 0

  async memberChoices(ids: string[]) {
    return new Map(ids.filter((id) => this.choices.has(id)).map((id) => [id, this.choices.get(id)!]))
  }
  async setMemberEnabled(memberId: string, enabled: boolean) {
    this.choices.set(memberId, enabled)
  }
  async companyTimeZone() {
    return this.company
  }
  async setCompanyTimeZone(timeZone: string) {
    this.company = timeZone
  }
  async ofDay(memberId: string, day: string) {
    return this.rows.find((r) => r.memberId === memberId && r.day === day) ?? null
  }
  async lastFinishedBefore(memberId: string, day: string) {
    const done = this.rows
      .filter((r) => r.memberId === memberId && r.day < day && (r.status === 'sent' || r.status === 'empty'))
      .sort((a, b) => b.windowEnd.getTime() - a.windowEnd.getTime())
    return done[0] ?? null
  }
  async claim(input: ClaimInput) {
    // No await before the write: two concurrent claims cannot both see an empty day.
    const held = this.rows.find((r) => r.memberId === input.memberId && r.day === input.day)
    if (held) {
      if (held.status !== 'failed' || held.attempts >= MAX_ATTEMPTS) return null
      Object.assign(held, { status: 'pending', attempts: held.attempts + 1, updatedAt: input.at })
      return { ...held }
    }
    const row: RecapDelivery = {
      id: `recap-${++this.seq}`,
      memberId: input.memberId,
      day: input.day,
      timeZone: input.timeZone,
      windowStart: input.windowStart,
      windowEnd: input.windowEnd,
      status: 'pending',
      body: null,
      attempts: 1,
      error: null,
      createdAt: input.at,
      updatedAt: input.at,
    }
    this.rows.push(row)
    return { ...row }
  }
  private row(id: string) {
    const r = this.rows.find((x) => x.id === id)
    if (!r) throw new Error(`no recap ${id}`)
    return r
  }
  async finish(id: string, outcome: { status: 'sent' | 'empty'; body: string | null }, at: Date) {
    Object.assign(this.row(id), { status: outcome.status, body: outcome.body, error: null, updatedAt: at })
  }
  async fail(id: string, error: string, at: Date) {
    Object.assign(this.row(id), { status: 'failed', error, updatedAt: at })
  }
  async forgetMember(memberId: string) {
    const settings = this.choices.delete(memberId) ? 1 : 0
    let deliveries = 0
    for (let i = this.rows.length - 1; i >= 0; i--)
      if (this.rows[i]!.memberId === memberId) {
        this.rows.splice(i, 1)
        deliveries++
      }
    return { settings, deliveries }
  }
  async newestSent(memberId: string, since: Date) {
    const sent = this.rows
      .filter((r) => r.memberId === memberId && r.status === 'sent' && r.createdAt.getTime() >= since.getTime())
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    return sent[0] ?? null
  }
}
