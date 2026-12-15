/**
 * The order a company import writes its tables in (plan/phase-export.md X4): parents before the
 * rows that point at them, computed from the target database's foreign keys — no superuser, no
 * switched-off FK checks. A cycle (two tables pointing at each other, or a table at itself: a
 * folder's parent) is broken at its nullable foreign keys: those columns are written NULL first and
 * set once every table of the cycle is in (`deferred`). A cycle with no nullable key can't be
 * written in any order and fails loud.
 */

export type ForeignKey = {
  name: string
  table: string
  columns: string[]
  refTable: string
  refColumns: string[]
  /** Every column of the key may be NULL. */
  nullable: boolean
}

export type LoadOrder = { order: string[]; deferred: ForeignKey[] }

export class LoadOrderError extends Error {
  constructor(message: string) {
    super(`company import: ${message}`)
    this.name = 'LoadOrderError'
  }
}

/** Strongly connected components (Tarjan), each a list of tables. */
function components(tables: readonly string[], edges: Map<string, Set<string>>): string[][] {
  let index = 0
  const idx = new Map<string, number>()
  const low = new Map<string, number>()
  const stack: string[] = []
  const on = new Set<string>()
  const out: string[][] = []
  const visit = (v: string) => {
    idx.set(v, index)
    low.set(v, index)
    index++
    stack.push(v)
    on.add(v)
    for (const w of edges.get(v) ?? []) {
      if (!idx.has(w)) {
        visit(w)
        low.set(v, Math.min(low.get(v)!, low.get(w)!))
      } else if (on.has(w)) low.set(v, Math.min(low.get(v)!, idx.get(w)!))
    }
    if (low.get(v) === idx.get(v)) {
      const c: string[] = []
      let w: string
      do {
        w = stack.pop()!
        on.delete(w)
        c.push(w)
      } while (w !== v)
      out.push(c.sort())
    }
  }
  for (const t of [...tables].sort()) if (!idx.has(t)) visit(t)
  return out
}

/**
 * Pure. `tables`: what the import writes; `fks`: the target's foreign keys (keys to or from a table
 * outside `tables` don't order anything). Ties keep alphabetical order, so the order is stable.
 */
export function loadOrder(tables: readonly string[], fks: readonly ForeignKey[]): LoadOrder {
  const set = new Set(tables)
  const inside = fks.filter((f) => set.has(f.table) && set.has(f.refTable))
  // child → parents (the child is written after its parents)
  const deps = (keys: readonly ForeignKey[]) => {
    const m = new Map<string, Set<string>>()
    for (const f of keys) (m.get(f.table) ?? m.set(f.table, new Set()).get(f.table)!).add(f.refTable)
    return m
  }
  const comp = components(tables, deps(inside))
  const compOf = new Map<string, number>()
  comp.forEach((c, i) => c.forEach((t) => compOf.set(t, i)))
  const cyclic = (f: ForeignKey) => compOf.get(f.table) === compOf.get(f.refTable)
  const deferred = inside.filter((f) => cyclic(f) && f.nullable)
  const kept = inside.filter((f) => !(cyclic(f) && f.nullable))
  // What is left must be acyclic: a cycle of NOT NULL keys can't be written in any order.
  const left = components(tables, deps(kept)).filter((c) => c.length > 1 || kept.some((f) => f.table === c[0] && f.refTable === c[0]))
  if (left.length) {
    throw new LoadOrderError(`these tables point at each other through keys that can't be empty, so no order can write them: ${left.map((c) => c.join(' ↔ ')).join('; ')}`)
  }
  // Kahn, alphabetical among the ready ones.
  const parents = deps(kept)
  const pending = new Map(tables.map((t) => [t, new Set([...(parents.get(t) ?? [])].filter((p) => p !== t))]))
  const order: string[] = []
  while (pending.size) {
    const ready = [...pending].filter(([, ps]) => ps.size === 0).map(([t]) => t).sort()
    if (!ready.length) throw new LoadOrderError('no table is ready although no cycle is left (a bug in the import order)')
    for (const t of ready) {
      order.push(t)
      pending.delete(t)
      for (const ps of pending.values()) ps.delete(t)
    }
  }
  return { order, deferred }
}
