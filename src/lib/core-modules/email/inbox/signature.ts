/**
 * "Generate signature" (wish 3a7f2bbe): a mail signature from what the company
 * already knows about the person — their name and position (org chart), the
 * company's name, and the address they write from. Composition is structure,
 * so this is a fixed template, no model: missing fields are left out, never
 * guessed. The person edits the text in the compose form before it is sent.
 */
export type SignatureFields = {
  name: string | null
  /** Their position in the org chart (org.chart `title`). */
  title: string | null
  company: string | null
  /** The mailbox address they write from. */
  email: string | null
}

/** The conventional signature delimiter ("-- " on its own line, RFC 3676 §4.3). */
export const SIGNATURE_DELIMITER = '-- '

/** The signature without the delimiter line: what a person edits and saves. */
export function signatureText(fields: SignatureFields): string {
  const clean = (v: string | null) => (v === null ? null : v.trim() || null)
  const name = clean(fields.name)
  const title = clean(fields.title)
  const company = clean(fields.company)
  const email = clean(fields.email)
  const role = [title, company].filter((v): v is string => v !== null).join(' · ')
  return [name, role || null, email].filter((v): v is string => v !== null).join('\n')
}

/** The signature as it stands in a mail: the text under its delimiter line. */
export const signatureBlock = (text: string): string => `${SIGNATURE_DELIMITER}\n${text}`

export function composeSignature(fields: SignatureFields): string {
  const text = signatureText(fields)
  return text === '' ? '' : signatureBlock(text)
}

export const MAX_SIGNATURE_CHARS = 2000

/** As saved: line ends as \n, no blank lines around it, and no delimiter line pasted along. */
export function cleanSignature(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((l) => l.trimEnd())
  while (lines[0] === '') lines.shift()
  if (lines[0] === '--') lines.shift()
  while (lines[0] === '') lines.shift()
  return lines.join('\n').trimEnd()
}

/**
 * A mail's text with the signature `next` in place of `previous` (both as saved; null = none). It sits
 * at the end of the person's own words, above `quoted` (the text a reply or forward carries).
 * `previous` is only replaced while it is still there word for word: an edited one is the person's.
 * When there was none to replace, `next` is added; with `previous` gone or edited, only if `add`.
 */
export function placeSignature(
  body: string,
  { previous, next, quoted, add = false }: { previous: string | null; next: string | null; quoted: string; add?: boolean },
): string {
  const tail = quoted !== '' && body.endsWith(quoted) ? quoted : ''
  const head = body.slice(0, body.length - tail.length)
  const block = (text: string | null) => (text === null ? '' : `\n\n${signatureBlock(text)}`)
  if (previous !== null) {
    const old = block(previous)
    const at = head.lastIndexOf(old)
    const end = at + old.length
    // Word for word: the line after it must not continue the signature's last line.
    if (at !== -1 && (end === head.length || head[end] === '\n')) return head.slice(0, at) + block(next) + head.slice(end) + tail
    if (!add) return body
  }
  return next === null ? body : head.trimEnd() + block(next) + tail
}
