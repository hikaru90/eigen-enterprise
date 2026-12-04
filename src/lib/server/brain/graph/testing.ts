import { createHash } from 'node:crypto'

/**
 * Test doubles for the company graph's model calls (specs only): a deterministic bag-of-words
 * vector, so near texts are near vectors without a provider.
 */
export const TEST_DIMS = 1536

export function bagOfWordsVector(text: string): number[] {
  const v = new Array<number>(TEST_DIMS).fill(0)
  const words = text.toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]{3,}/gu) ?? []
  for (const w of words) {
    const h = createHash('sha1').update(w).digest()
    v[h.readUInt16BE(0) % TEST_DIMS] += 1
  }
  if (words.length === 0) v[0] = 1
  const norm = Math.sqrt(v.reduce((a, b) => a + b * b, 0))
  return v.map((x) => x / norm)
}
