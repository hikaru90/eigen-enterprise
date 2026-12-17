/**
 * npm run lint:i18n — every hard-coded person-visible text and every English
 * message without its German one, as `file:line [kind] text`, then a count per
 * kind. Exits 1 on any hit; the gate is zero. Rules: src/lib/i18n/i18n-scan.ts.
 */
import { scanRepo, formatHit } from '../src/lib/i18n/i18n-scan'

const root = process.cwd()
const hits = scanRepo(root)
for (const hit of hits) console.log(formatHit(hit))
if (hits.length === 0) {
  console.log('lint:i18n: no hard-coded person-visible text, German complete')
  process.exit(0)
}
const byKind = new Map<string, number>()
for (const h of hits) byKind.set(h.kind, (byKind.get(h.kind) ?? 0) + 1)
console.error(
  `\nlint:i18n: ${hits.length} hits (${[...byKind].map(([k, n]) => `${k} ${n}`).join(', ')}) in ${new Set(hits.map((h) => h.file)).size} files`,
)
process.exit(1)
