/** One path segment a file system and a zip accept (a name is kept, only unsafe characters change). */
export function safeSegment(name: string): string {
  // eslint-disable-next-line no-control-regex
  const s = name.replace(/[/\\\u0000-\u001f]/g, '_').trim()
  if (s === '' || s === '.' || s === '..') return '_'
  return s
}
