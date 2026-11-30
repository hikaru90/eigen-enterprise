/** A value escaped for a double-quoted HTML attribute. */
export function htmlAttr(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
}
