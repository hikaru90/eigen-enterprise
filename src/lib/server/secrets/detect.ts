import { anyRefPattern, type SecretKind } from '$lib/secrets/refs'

/**
 * Finds credentials in a text by their FORMAT, on this server, before anything is sent. No model
 * is asked: asking one would send it the secret. Two structures count:
 * - the issuers' own key formats (GitHub, Stripe, a PEM private key, a JWT, …);
 * - an assignment to a field that is called a credential (`password: …`, `API_KEY=…`,
 *   `"client_secret": "…"`), when the value looks like one: at least 6 characters and not only letters.
 *   A quoted password may hold spaces, then it needs a digit (a sentence in quotes is no password).
 * A secret in free prose has no format and is not found ("the word is bluebird"); the provider's own
 * check may still refuse such a message (LlmContentBlockedError).
 */

export type FoundSecret = { start: number; end: number; kind: SecretKind; value: string }

const FORMATS: ReadonlyArray<{ kind: SecretKind; pattern: RegExp; group?: number }> = [
  // The line breaks may be written as \n (a key inside JSON).
  { kind: 'private-key', pattern: /-----BEGIN ((?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?)-----[\s\S]{1,20000}?-----END \1-----/g },
  { kind: 'github-token', pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{50,255})/g },
  { kind: 'token', pattern: /\bglpat-[A-Za-z0-9_-]{20,}/g },
  { kind: 'slack-token', pattern: /\b(?:xox[abeoprs]|xapp)-[A-Za-z0-9-]{10,}/g },
  { kind: 'stripe-key', pattern: /\b(?:[sr]k_(?:live|test)_[A-Za-z0-9]{16,}|whsec_[A-Za-z0-9+/=]{16,})/g },
  { kind: 'google-key', pattern: /\b(?:AIza[A-Za-z0-9_-]{35}|GOCSPX-[A-Za-z0-9_-]{20,}|ya29\.[A-Za-z0-9_-]{20,})/g },
  { kind: 'aws-key', pattern: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g },
  { kind: 'api-key', pattern: /\bsk-[A-Za-z0-9_-]{20,}/g },
  { kind: 'api-key', pattern: /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g },
  { kind: 'api-key', pattern: /\bph[cx]_[A-Za-z0-9]{20,}/g },
  { kind: 'api-key', pattern: /\beigen_[0-9a-f]{32,}/g },
  { kind: 'token', pattern: /\b(?:npm_[A-Za-z0-9]{36}|hf_[A-Za-z0-9]{30,}|dop_v1_[0-9a-f]{64}|shp(?:at|ca|pa|ss)_[0-9a-fA-F]{32})/g },
  { kind: 'token', pattern: /\b[0-9]{8,10}:AA[A-Za-z0-9_-]{33}(?![A-Za-z0-9_-])/g },
  { kind: 'token', pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
  { kind: 'token', pattern: /\bBearer\s+([A-Za-z0-9._~+/=-]{20,})/g, group: 1 },
  // scheme://user:password@host
  { kind: 'password', pattern: /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s/:@"'\\]{0,128}:([^\s/@"'\\]{3,256})@/g, group: 1 },
]

const sep = '[ _-]?'
const FIELDS: ReadonlyArray<{ kind: SecretKind; names: string }> = [
  { kind: 'password', names: 'password|passwort|kennwort|passphrase|passwd|pwd' },
  {
    kind: 'api-key',
    names: `api${sep}key|api${sep}schl(?:ü|ue)ssel|secret${sep}(?:access${sep})?key|access${sep}key|private${sep}key|encryption${sep}key`,
  },
  { kind: 'token', names: `client${sep}secret|(?:access|auth|refresh|bearer|api|bot)${sep}token|secret` },
]

/** After the name: its closing quote or bold mark, then `:` or `=`. */
const IS = '(?:\\\\?["\'`]|\\*\\*)?[ \\t]*(?::|=)[ \\t]*(?:\\*\\*[ \\t]*)?'
/**
 * One character of a value. A quote ends it, unless the value plainly goes on behind it (`ab"cd1`); a
 * backslash too when it writes a line break or a quote (text inside JSON).
 */
const CHAR = '(?:[^\\s"\'`\\\\]|\\\\(?![nrtu"\'`\\\\])|\\\\?["\'`](?=[A-Za-z0-9!?#$%&*+@^~_-]))'

/** `name = value`, `"name": "value"`, also inside a JSON string (`\"name\":\"value\"`). */
const ASSIGNMENTS = FIELDS.map(({ kind, names }) => ({
  kind,
  pattern: new RegExp(`(?:${names})${IS}(\\\\?["'\`])?(${CHAR}{6,512})`, 'gi'),
}))

/** `password: "two words 7"`: only between quotes, on one line. */
const QUOTED_PASSWORD = new RegExp(`(?:${FIELDS[0]!.names})${IS}(\\\\?["'\`])((?:(?!\\1)[^\\n\\\\]){6,256})\\1`, 'gi')

/** What a sentence or markup puts after an unquoted value. `!` and `?` stay: passwords end in them (Sommer2026!). */
const TRAILING = /(?:\*\*|[.,;:)\]}>])+$/

/** An unquoted value ends where the next URL parameter, HTML tag or `;Name=` of a connection string begins. */
function unquoted(raw: string, inUrl: boolean): string {
  const tag = raw.search(/<\/?[a-z]/i)
  const next = inUrl ? raw.indexOf('&') : -1
  const field = raw.search(/[;,][a-z][\w-]*=/i)
  const end = Math.min(...[tag, next, field, raw.length].filter((i) => i >= 0))
  return raw.slice(0, end).replace(TRAILING, '')
}

/** Whether an assigned value can be a credential: not a word, a placeholder, a variable or code. */
function looksAssigned(value: string): boolean {
  if (value.length < 6) return false
  if (/^\p{L}+$/u.test(value)) return false
  if (/^[$<{[(%]/.test(value) || /^[*•x.…_-]+$/i.test(value)) return false
  if (/^(?:process\.env|import\.meta|env)\b/.test(value)) return false
  if (/^[A-Za-z_$][\w$]*(?:\.[\w$]+)+\(/.test(value)) return false
  // A call or a member path: z.string(), form.password (one with a digit may as well be a password)
  if (!/\d/.test(value) && /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*(?:\(.*|\.[A-Za-z_$][\w$]*)$/.test(value)) return false
  return true
}

export function findSecrets(text: string): FoundSecret[] {
  if (text.length < 6) return []
  const taken: Array<{ start: number; end: number }> = []
  const found: FoundSecret[] = []
  const free = (start: number, end: number) => taken.every((t) => end <= t.start || start >= t.end)
  // What is already a reference is no secret (`secret://…` would read as an assignment to "secret").
  for (const m of text.matchAll(anyRefPattern())) taken.push({ start: m.index, end: m.index + m[0].length })
  const take = (start: number, value: string, kind: SecretKind) => {
    const end = start + value.length
    if (!free(start, end)) return
    taken.push({ start, end })
    found.push({ start, end, kind, value })
  }
  for (const { kind, pattern, group } of FORMATS) {
    for (const m of text.matchAll(pattern)) {
      const value = group === undefined ? m[0] : m[group]!
      take(m.index + m[0].lastIndexOf(value), value, kind)
    }
  }
  for (const m of text.matchAll(QUOTED_PASSWORD)) {
    const value = m[2]!
    if (/\s/.test(value) && /\d/.test(value)) take(m.index + m[0].length - m[1]!.length - value.length, value, 'password')
  }
  for (const { kind, pattern } of ASSIGNMENTS) {
    for (const m of text.matchAll(pattern)) {
      const raw = m[2]!
      const value = m[1] ? raw : unquoted(raw, /[?&]/.test(text[m.index - 1] ?? ''))
      if (looksAssigned(value)) take(m.index + m[0].length - raw.length, value, kind)
    }
  }
  return found.sort((a, b) => a.start - b.start)
}

/** The text with each found secret replaced by what `ref` returns for it. */
export function replaceSecrets(text: string, found: readonly FoundSecret[], ref: (secret: FoundSecret) => string): string {
  let out = ''
  let at = 0
  for (const s of found) {
    out += text.slice(at, s.start) + ref(s)
    at = s.end
  }
  return out + text.slice(at)
}

/** A key copied out of JSON has its line breaks written as \n: kept as the key itself. */
export function secretValue(found: FoundSecret): string {
  return found.kind === 'private-key' && !found.value.includes('\n') ? found.value.replaceAll('\\n', '\n') : found.value
}
