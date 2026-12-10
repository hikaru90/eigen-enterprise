/**
 * The `prop:name` pairs of a `data-owl-token` attribute
 * (`background-color:primary;color:primaryForeground`), in order. Client-safe:
 * the builder shows which brand tokens an element follows; tokens.ts applies them.
 */
export function tokenRefs(raw: string | null | undefined): Array<[prop: string, name: string]> {
  if (!raw) return []
  const out: Array<[string, string]> = []
  for (const chunk of raw.split(';')) {
    const idx = chunk.indexOf(':')
    if (idx === -1) continue
    const prop = chunk.slice(0, idx).trim().toLowerCase()
    const name = chunk.slice(idx + 1).trim()
    if (prop && name) out.push([prop, name])
  }
  return out
}
