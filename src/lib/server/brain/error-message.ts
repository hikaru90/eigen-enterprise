/**
 * What a failed brain item records and logs: the innermost cause first (drizzle's "Failed query: …"
 * carries Postgres's reason only in `cause`, after a query and params long enough to be cut off at
 * the stored 2000 characters), with Postgres's code and detail, then the outer message, shortened.
 */
export function brainErrorMessage(err: unknown): string {
  const chain: unknown[] = []
  for (let e: unknown = err; e !== undefined && e !== null && chain.length < 5; e = e instanceof Error ? e.cause : undefined) chain.push(e)
  const describe = (e: unknown): string => {
    if (!(e instanceof Error)) return String(e)
    const pg = e as Error & { code?: unknown; detail?: unknown }
    const extra = [typeof pg.code === 'string' ? `code ${pg.code}` : '', typeof pg.detail === 'string' ? pg.detail : ''].filter(Boolean).join('; ')
    return extra ? `${e.message} (${extra})` : e.message
  }
  if (chain.length <= 1) return describe(err)
  const outer = describe(chain[0])
  return `${describe(chain[chain.length - 1])} ← ${outer.length > 300 ? `${outer.slice(0, 300)}…` : outer}`
}
