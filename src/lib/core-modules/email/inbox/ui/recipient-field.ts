/**
 * The recipient field as chips (wish: "how do I enter several addresses?"):
 * the field posts one comma-separated header value (`Name <a@b.c>, d@e.f`);
 * on screen each recipient is a chip. Header syntax only — splitting on
 * separators outside quotes and angle brackets, and an address syntax check.
 */

export type Suggestion = {
  name: string | null
  address: string
  source: 'member' | 'contact' | 'history'
}

export type Person = { name: string | null; address: string }

function quoteName(name: string): string {
  return /[",;<>@()[\]:\\]/.test(name) ? `"${name.replace(/[\\"]/g, (c) => `\\${c}`)}"` : name
}

/** One recipient in header syntax: `Name <address>` or the bare address. */
export function formatPerson(p: Person): string {
  return p.name ? `${quoteName(p.name)} <${p.address}>` : p.address
}

/** The entries of a header value, split on `,` / `;` outside quotes and `<…>`; empty parts dropped. */
export function splitRecipients(value: string): string[] {
  const out: string[] = []
  let cur = ''
  let quoted = false
  let angle = false
  for (let i = 0; i < value.length; i++) {
    const c = value[i]!
    if (quoted && c === '\\' && i + 1 < value.length) {
      cur += c + value[++i]
      continue
    }
    if (c === '"' && !angle) quoted = !quoted
    else if (c === '<' && !quoted) angle = true
    else if (c === '>' && !quoted) angle = false
    if ((c === ',' || c === ';') && !quoted && !angle) {
      if (cur.trim() !== '') out.push(cur.trim())
      cur = ''
      continue
    }
    cur += c
  }
  if (cur.trim() !== '') out.push(cur.trim())
  return out
}

const ADDRESS = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/

/** The address of an entry: inside `<…>` when present, else the entry itself. */
export function addressOf(entry: string): string {
  const m = /<([^>]*)>\s*$/.exec(entry)
  return (m ? m[1]! : entry).trim()
}

/** The name of an entry (`"Voss, Mara" <m@x>` → `Voss, Mara`), or null for a bare address. */
export function nameOf(entry: string): string | null {
  const m = /^(.*)<[^>]*>\s*$/.exec(entry)
  if (!m) return null
  const raw = m[1]!.trim()
  const name = raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1).replace(/\\(.)/g, '$1') : raw
  return name === '' ? null : name
}

/** Address syntax: one `@`, a dotted domain, no spaces or header punctuation. */
export function isValidEntry(entry: string): boolean {
  return ADDRESS.test(addressOf(entry))
}

/** A bare address the person typed in full (space may end it; a name may not). */
export function isBareAddress(text: string): boolean {
  return ADDRESS.test(text.trim())
}

/** The posted header value: the chips, then whatever is still typed. */
export function joinRecipients(entries: string[], typing = ''): string {
  return [...entries, typing.trim()].filter((e) => e !== '').join(', ')
}
