/**
 * The recipient field as typed (`Name <a@b.c>, d@e.f, ma`): which part is the
 * address being typed now (after the last comma or semicolon), and the field
 * with that part replaced by a chosen suggestion. Header syntax only.
 */

export type Suggestion = {
  name: string | null
  address: string
  source: 'member' | 'contact' | 'history'
}

function lastSeparator(value: string): number {
  return Math.max(value.lastIndexOf(','), value.lastIndexOf(';'))
}

/** The address being typed: the text after the last separator, trimmed. */
export function currentToken(value: string): string {
  return value.slice(lastSeparator(value) + 1).trim()
}

function quoteName(name: string): string {
  return /[",;<>@()[\]:\\]/.test(name) ? `"${name.replace(/[\\"]/g, (c) => `\\${c}`)}"` : name
}

/** The field with the typed part replaced by `Name <address>`, ready for the next one. */
export function applySuggestion(value: string, s: Suggestion): string {
  const head = value.slice(0, lastSeparator(value) + 1)
  const person = s.name ? `${quoteName(s.name)} <${s.address}>` : s.address
  return `${head.trim() === '' ? '' : `${head.trimEnd()} `}${person}, `
}
