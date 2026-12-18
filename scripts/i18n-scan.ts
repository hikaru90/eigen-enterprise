/**
 * npm run lint:i18n — every hard-coded person-visible text and every English
 * message without its German one, as `file:line [kind] text`, then a count per
 * kind. Exits 1 on any hit; the gate is zero. Rules: src/lib/i18n/i18n-scan.ts.
 */
import { reportHits } from '../contracts/sdk/i18n-scan/scan.ts'
import { scanRepo } from '../src/lib/i18n/i18n-scan'

process.exit(reportHits(scanRepo(process.cwd()), 'lint:i18n', 'no hard-coded person-visible text, German complete'))
