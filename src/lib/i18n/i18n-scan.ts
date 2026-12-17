import { readFileSync } from 'node:fs'
import path from 'node:path'
import { findHardcodedText } from './hardcoded-text'
import { findHardcodedScriptText } from './hardcoded-ts-text'
import { translatedFiles, uiTsFiles } from './translated-scope'
import { UNTRANSLATABLE_TEXT } from './untranslatable'

/**
 * The whole-repo i18n guard (npm run lint:i18n, scripts/i18n-scan.ts): hard-coded
 * person-visible text in Svelte and UI TypeScript, and English messages without a
 * complete German one. The gate is zero hits.
 */
export type I18nHit = {
  file: string
  line: number
  /** text | attribute | prop | expression | property | de-missing | de-params */
  kind: string
  /** The attribute/prop/property name, or the message key. */
  name?: string
  text: string
}

export function formatHit(h: I18nHit): string {
  const what = h.name ? `${h.name}="${h.text}"` : h.text
  return `${h.file}:${h.line} [${h.kind}] ${what}`
}

export function svelteHits(root: string, file: string): I18nHit[] {
  return findHardcodedText(readFileSync(path.join(root, file), 'utf8'), UNTRANSLATABLE_TEXT).map(
    (h) => ({
      file,
      line: h.line,
      kind: h.kind,
      name: h.attribute,
      text: h.text,
    }),
  )
}

export function tsHits(root: string, file: string): I18nHit[] {
  return findHardcodedScriptText(
    readFileSync(path.join(root, file), 'utf8'),
    UNTRANSLATABLE_TEXT,
    file,
  ).map((h) => ({
    file,
    line: h.line,
    kind: h.kind,
    name: h.attribute,
    text: h.text,
  }))
}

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
  return [
    ...translatedFiles(root).flatMap((f) => svelteHits(root, f)),
    ...uiTsFiles(root).flatMap((f) => tsHits(root, f)),
    ...germanHits(root),
  ]
}
