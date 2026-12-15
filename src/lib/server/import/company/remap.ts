/**
 * Ids in imported rows (plan/phase-export.md X4). Two maps rewrite every value of every row, columns
 * and JSON alike:
 *
 * - people: an exported person's user id → their member here (people.ts). User ids also sit inside
 *   other values (a brain row's access key `user:<id>`, an audience's member list), so a person's id
 *   is replaced wherever it occurs in a string. User ids are long random tokens: this is id
 *   rewriting, not reading meaning out of text.
 * - merged rows: an exported row that met an existing row on a unique key (run.ts) → that row's id.
 *   Replaced only where a value IS that id (uuid columns and JSON values).
 */

export class IdRewriter {
  private readonly people: Map<string, string>
  private readonly merged = new Map<string, string>()
  private pattern: RegExp | null

  constructor(people: Record<string, string>) {
    this.people = new Map(Object.entries(people).filter(([from, to]) => from !== to))
    const ids = [...this.people.keys()].sort((a, b) => b.length - a.length).map((id) => id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    this.pattern = ids.length ? new RegExp(ids.join('|'), 'g') : null
  }

  /** The existing row `to` stands for the exported row `from` from now on. */
  merge(from: string, to: string): void {
    if (from !== to) this.merged.set(from, to)
  }

  get mergedCount(): number {
    return this.merged.size
  }

  private string(s: string): string {
    const merged = this.merged.get(s)
    if (merged !== undefined) return merged
    const person = this.people.get(s)
    if (person !== undefined) return person
    return this.pattern ? s.replace(this.pattern, (id) => this.people.get(id)!) : s
  }

  value(v: unknown): unknown {
    if (typeof v === 'string') return this.string(v)
    if (Array.isArray(v)) return v.map((x) => this.value(x))
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {}
      for (const [k, x] of Object.entries(v)) out[this.string(k)] = this.value(x)
      return out
    }
    return v
  }

  row(r: Record<string, unknown>): Record<string, unknown> {
    return this.value(r) as Record<string, unknown>
  }
}
