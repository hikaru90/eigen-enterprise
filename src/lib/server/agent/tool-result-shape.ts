/**
 * A tool result shaped to a character budget before the model sees it (brain cost cut,
 * 2026-12-15). A tool result stays in the conversation, so every new character is paid once
 * as new input and then again (cheaply, as a cache hit) on every later step. A result whose
 * JSON fits the budget is sent unchanged; a larger one is shrunk STRUCTURALLY — never by
 * reading what it says:
 *
 * 1. Long strings are clipped, longest first, down to one common length (water-filling: the
 *    longest is cut to the next-longest, and so on), keeping each head and appending
 *    `…[+N chars]`. A single long text (a document's content) thereby keeps as much of the
 *    budget as possible. Strings are not clipped below STRING_FLOOR in this step.
 * 2. If strings at STRING_FLOOR still do not fit, lists are cut, largest (serialized) first:
 *    the first items are kept and `{"_more": N}` is appended. The largest list is cut until the
 *    whole fits or it is no larger than the next-largest list outside it; repeat until it fits
 *    or every list is down to one item. Then step 1 runs again on the cut result, so strings
 *    get back whatever room the cuts freed.
 * 3. If it still does not fit, strings are clipped below STRING_FLOOR, down to STRING_HARD_FLOOR.
 * 4. If even that does not fit (deep nesting, objects with very many keys), the result is sent as
 *    `{"_cut": "<head of its JSON>…[+N chars]"}`.
 *
 * The JSON part is always valid JSON, and one closing line says how to get more. Pure and
 * deterministic: the same result always gives the same text (prompt-cache stable).
 */

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

/** Step 1 never clips a string below this many characters. */
export const STRING_FLOOR = 200
/** Step 3 clips down to this many characters at most. */
export const STRING_HARD_FLOOR = 24

/** The line after a shaped result: what was done, and how to ask for more. */
export function shapedResultHint(fullChars: number, budget: number): string {
  return `[result shaped to fit ${budget} of its ${fullChars} characters: long texts end in "…[+N chars]", long lists in {"_more":N}. To see more, call the tool again narrower — one item by its id (the tool's get/read), a limit/offset or page, or a narrower query.]`
}

/**
 * The model-visible text of a tool result: its JSON when that fits `budget` characters,
 * otherwise the shaped JSON plus one hint line, together at most `budget` characters.
 */
export function shapeToolResult(result: unknown, budget: number): string {
  const text = JSON.stringify(result ?? null) as string | undefined
  if (text === undefined) throw new Error('tool result is not JSON-serializable')
  if (text.length <= budget) return text
  const hint = shapedResultHint(text.length, budget)
  const target = budget - hint.length - 1
  if (target < 64) throw new Error(`tool result budget ${budget} leaves no room for a shaped result`)
  return `${shapeJson(JSON.parse(text) as Json, target)}\n${hint}`
}

/** `value` as JSON text of at most `target` characters (see the module doc for the steps). */
export function shapeJson(value: Json, target: number): string {
  const noCuts: Cuts = new Map()
  const longest = longestString(value)
  const strings = fitStrings(value, noCuts, STRING_FLOOR, longest, target)
  if (strings !== null) return strings

  const cuts = cutLists(value, target)
  const afterCuts = fitStrings(value, cuts, STRING_FLOOR, longest, target)
  if (afterCuts !== null) return afterCuts

  const hard = fitStrings(value, cuts, STRING_HARD_FLOOR, STRING_FLOOR, target)
  if (hard !== null) return hard

  const smallest = JSON.stringify(render(value, cuts, STRING_HARD_FLOOR, ''))
  const whole = largestFitting(0, smallest.length, target, (keep) =>
    JSON.stringify({ _cut: clipString(smallest, keep) }),
  )
  if (whole === null) throw new Error(`a tool result cannot be shaped into ${target} characters`)
  return whole
}

/** List cuts: path of a list in the original value → how many of its first items are kept. */
type Cuts = Map<string, number>

function childPath(parent: string, key: string | number): string {
  return typeof key === 'number' ? `${parent}[${key}]` : `${parent}[${JSON.stringify(key)}]`
}

/** `s` keeps its first `cap` characters and says how many were left out; never longer than `s`. */
export function clipString(s: string, cap: number): string {
  if (s.length <= cap) return s
  let headLength = cap
  // Never split a surrogate pair (an emoji) in two.
  if (headLength > 0) {
    const last = s.charCodeAt(headLength - 1)
    if (last >= 0xd800 && last <= 0xdbff) headLength -= 1
  }
  const clipped = `${s.slice(0, headLength)}…[+${s.length - headLength} chars]`
  return clipped.length < s.length ? clipped : s
}

/** The value with the list cuts applied and every string clipped at `cap` characters. */
function render(value: Json, cuts: Cuts, cap: number, path: string): Json {
  if (typeof value === 'string') return clipString(value, cap)
  if (Array.isArray(value)) {
    const keep = cuts.get(path)
    const kept = keep === undefined ? value : value.slice(0, keep)
    const out: Json[] = kept.map((item, i) => render(item, cuts, cap, childPath(path, i)))
    if (keep !== undefined) out.push({ _more: value.length - keep })
    return out
  }
  if (value !== null && typeof value === 'object') {
    const out: { [key: string]: Json } = {}
    for (const [key, item] of Object.entries(value)) out[key] = render(item, cuts, cap, childPath(path, key))
    return out
  }
  return value
}

function longestString(value: Json): number {
  if (typeof value === 'string') return value.length
  if (Array.isArray(value)) return value.reduce<number>((max, item) => Math.max(max, longestString(item)), 0)
  if (value !== null && typeof value === 'object') {
    return Object.values(value).reduce<number>((max, item) => Math.max(max, longestString(item)), 0)
  }
  return 0
}

/**
 * The largest x in [lo, hi] whose text fits `target` characters, as that text; null when even
 * `lo` does not fit. `textOf` must grow (not strictly) with x.
 */
function largestFitting(lo: number, hi: number, target: number, textOf: (x: number) => string): string | null {
  const atLo = textOf(lo)
  if (atLo.length > target) return null
  let best = atLo
  let low = lo + 1
  let high = hi
  while (low <= high) {
    const mid = Math.floor((low + high) / 2)
    const text = textOf(mid)
    if (text.length <= target) {
      best = text
      low = mid + 1
    } else {
      high = mid - 1
    }
  }
  return best
}

/** Step 1/3: every string clipped at the largest common length in [lo, hi] that fits. */
function fitStrings(value: Json, cuts: Cuts, lo: number, hi: number, target: number): string | null {
  return largestFitting(lo, Math.max(lo, hi), target, (cap) => JSON.stringify(render(value, cuts, cap, '')))
}

type ListSite = { path: string; node: Json[]; size: number; visible: number }

/** Every list in the value as currently cut: its path, its serialized size and how many items it shows. */
function listSites(value: Json, cuts: Cuts, path: string, out: ListSite[]): void {
  if (Array.isArray(value)) {
    const visible = cuts.get(path) ?? value.length
    out.push({ path, node: value, size: JSON.stringify(render(value, cuts, STRING_FLOOR, path)).length, visible })
    for (let i = 0; i < visible; i++) listSites(value[i]!, cuts, childPath(path, i), out)
    return
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) listSites(item, cuts, childPath(path, key), out)
  }
}

/**
 * Step 2: cut lists, largest first, with strings at STRING_FLOOR, until it fits or no list can
 * shrink. The largest list is cut until the whole fits or it is no larger than the next-largest
 * list outside it, so sibling lists shrink together instead of the first one losing everything.
 */
function cutLists(value: Json, target: number): Cuts {
  const cuts: Cuts = new Map()
  const sizeOf = (node: Json, next: Cuts, path: string) => JSON.stringify(render(node, next, STRING_FLOOR, path)).length
  for (;;) {
    if (sizeOf(value, cuts, '') <= target) return cuts
    const sites: ListSite[] = []
    listSites(value, cuts, '', sites)
    const cuttable = sites.filter((site) => site.visible > 1)
    let largest: ListSite | null = null
    // Largest first; on a tie the first in document order.
    for (const site of cuttable) if (largest === null || site.size > largest.size) largest = site
    if (largest === null) return cuts
    const inside = `${largest.path}[`
    let other: number | null = null
    for (const site of cuttable) {
      if (site === largest || site.path.startsWith(inside)) continue
      if (other === null || site.size > other) other = site.size
    }
    const { path, node } = largest
    const enough = (keep: number) => {
      const next = new Map(cuts).set(path, keep)
      return sizeOf(value, next, '') <= target || (other !== null && sizeOf(node, next, path) <= other)
    }
    // The most first items that are enough; at least one, always fewer than now (progress).
    let keep = 1
    let low = 2
    let high = largest.visible - 1
    while (low <= high) {
      const mid = Math.floor((low + high) / 2)
      if (enough(mid)) {
        keep = mid
        low = mid + 1
      } else {
        high = mid - 1
      }
    }
    cuts.set(path, keep)
  }
}
