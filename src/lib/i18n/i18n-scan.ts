import { readFileSync } from 'node:fs'
import path from 'node:path'
import { formatHit, scopeHits, svelteHits as sdkSvelteHits, tsHits as sdkTsHits, type I18nHit } from '../../../contracts/sdk/i18n-scan/scan.ts'
import { UNTRANSLATABLE_TEXT } from '../../../contracts/sdk/i18n-scan/untranslatable.ts'
import { coreScope } from './translated-scope'

/**
 * The whole-repo i18n guard (npm run lint:i18n, scripts/i18n-scan.ts): hard-coded
 * person-visible text in Svelte and UI TypeScript, and English messages without a
 * complete German one. The gate is zero hits. The hard-coded-text rules are the SDK's
 * (contracts/sdk/i18n-scan), which every module repo runs as `check:i18n`.
 */
export { formatHit, type I18nHit }

export const svelteHits = (root: string, file: string): I18nHit[] => sdkSvelteHits(root, file, UNTRANSLATABLE_TEXT)
export const tsHits = (root: string, file: string): I18nHit[] => sdkTsHits(root, file, UNTRANSLATABLE_TEXT)

/** `{param}` names of a message, sorted. */
export const messageParams = (text: string): string[] =>
  [...text.matchAll(/\{(\w+)\}/g)].map((p) => p[1]!).sort()

/** Every English key needs a non-empty German message with the same `{params}`. */
export function germanHits(root: string): I18nHit[] {
  const enFile = 'messages/en.json'
  const enSource = readFileSync(path.join(root, enFile), 'utf8')
  const en = JSON.parse(enSource) as Record<string, unknown>
  const de = JSON.parse(readFileSync(path.join(root, 'messages/de.json'), 'utf8')) as Record<
    string,
    unknown
  >
  const lines = enSource.split('\n')
  const lineOf = (key: string) => lines.findIndex((l) => l.includes(`"${key}":`)) + 1
  const hits: I18nHit[] = []
  for (const [key, value] of Object.entries(en)) {
    if (key === '$schema' || typeof value !== 'string') continue
    const german = de[key]
    if (typeof german !== 'string' || german.trim() === '') {
      hits.push({ file: enFile, line: lineOf(key), kind: 'de-missing', name: key, text: value })
    } else if (messageParams(value).join() !== messageParams(german).join()) {
      hits.push({
        file: enFile,
        line: lineOf(key),
        kind: 'de-params',
        name: key,
        text: `${value} | de: ${german}`,
      })
    }
  }
  return hits
}

export function scanRepo(root: string): I18nHit[] {
  return [...scopeHits(root, coreScope(root), UNTRANSLATABLE_TEXT), ...germanHits(root)]
}
