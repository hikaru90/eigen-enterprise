/**
 * Deterministic JSON for hashing ledger events: object keys sorted by UTF-16 code units,
 * no whitespace, arrays in order, strings as JSON.stringify writes them. Anything without
 * one exact JSON form (undefined, functions, symbols, bigint, NaN/±Infinity, Dates, Maps,
 * class instances) throws — the caller converts first (a Date to its ISO string).
 */
export function canonicalJson(value: unknown): string {
  return write(value, '$')
}

function write(value: unknown, path: string): string {
  if (value === null) return 'null'
  switch (typeof value) {
    case 'string':
      return JSON.stringify(value)
    case 'boolean':
      return value ? 'true' : 'false'
    case 'number':
      if (!Number.isFinite(value)) throw new TypeError(`canonicalJson: ${path} is ${value}, which has no JSON form`)
      return JSON.stringify(value)
    case 'object':
      break
    default:
      throw new TypeError(`canonicalJson: ${path} is a ${typeof value}, which has no JSON form`)
  }
  if (Array.isArray(value)) {
    return `[${value.map((v, i) => write(v, `${path}[${i}]`)).join(',')}]`
  }
  const proto = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) {
    throw new TypeError(`canonicalJson: ${path} is not a plain object (${proto?.constructor?.name ?? 'unknown'}); convert it first`)
  }
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  return `{${keys.map((k) => `${JSON.stringify(k)}:${write(obj[k], `${path}.${k}`)}`).join(',')}}`
}
