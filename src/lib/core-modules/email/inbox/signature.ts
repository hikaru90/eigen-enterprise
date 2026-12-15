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

export function composeSignature(fields: SignatureFields): string {
  const clean = (v: string | null) => (v === null ? null : v.trim() || null)
  const name = clean(fields.name)
  const title = clean(fields.title)
  const company = clean(fields.company)
  const email = clean(fields.email)
  const role = [title, company].filter((v): v is string => v !== null).join(' · ')
  const lines = [name, role || null, email].filter((v): v is string => v !== null)
  if (lines.length === 0) return ''
  return [SIGNATURE_DELIMITER, ...lines].join('\n')
}
