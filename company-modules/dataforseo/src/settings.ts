import { moduleError, ModuleCallError, type ModuleDataApi } from '../vendor/eigen-sdk/module-runtime.ts'

/**
 * The module's settings, one data.* file (`settings.json`): the monthly spending limit (USD;
 * nothing runs while it is unset), the domain whose ranks and AI citations are tracked, how deep
 * the SERP is checked and which AI engines the weekly GEO run asks.
 */

export const SETTINGS_PATH = 'settings.json'

/** The AI engines a GEO question is asked of, each one DataForSEO endpoint. */
export const GEO_ENGINES = ['chat_gpt_scraper', 'google_ai_overview', 'chat_gpt_responses'] as const
export type GeoEngine = (typeof GEO_ENGINES)[number]

/** SERP depth: DataForSEO bills per 10 results, so only multiples of 10. */
export const RANK_DEPTHS = [10, 20, 30, 50, 100] as const

export type Settings = {
  monthlyLimitUsd: number | null
  targetDomain: string | null
  rankDepth: number
  geoEngines: GeoEngine[]
  /** The model LLM Responses asks (`gpt-4.1-mini`, …); chat_gpt_responses runs only with one. */
  llmResponsesModel: string | null
}

export const DEFAULT_SETTINGS: Settings = {
  monthlyLimitUsd: null,
  targetDomain: null,
  rankDepth: 10,
  geoEngines: ['chat_gpt_scraper', 'google_ai_overview'],
  llmResponsesModel: null,
}

export const MAX_MONTHLY_LIMIT_USD = 10_000

/** A host name: labels of letters, digits and "-", joined by dots, at least two labels. */
const HOST = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/
const MODEL = /^[a-z0-9][a-z0-9.:-]{0,79}$/

export async function readSettings(data: ModuleDataApi): Promise<Settings> {
  try {
    const { content } = await data.get(SETTINGS_PATH)
    return { ...DEFAULT_SETTINGS, ...(content as Partial<Settings>) }
  } catch (err) {
    if (err instanceof ModuleCallError && err.code === 'data_not_found') return { ...DEFAULT_SETTINGS }
    throw err
  }
}

export type SettingsPatch = Partial<Settings>

/** Validates a patch and writes the merged settings; returns them. */
export async function writeSettings(data: ModuleDataApi, patch: SettingsPatch): Promise<Settings> {
  const next = { ...(await readSettings(data)) }
  if (patch.monthlyLimitUsd !== undefined) {
    const v = patch.monthlyLimitUsd
    if (v !== null && (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > MAX_MONTHLY_LIMIT_USD)) {
      throw moduleError('invalid_input', `monthlyLimitUsd must be a number above 0 and at most ${MAX_MONTHLY_LIMIT_USD}, or null`)
    }
    next.monthlyLimitUsd = v
  }
  if (patch.targetDomain !== undefined) {
    const v = patch.targetDomain === null ? null : patch.targetDomain.trim().toLowerCase().replace(/\.$/, '')
    if (v !== null && !HOST.test(v)) {
      throw moduleError('invalid_input', `targetDomain must be a domain like example.com (no https://, no path), got "${patch.targetDomain}"`)
    }
    next.targetDomain = v
  }
  if (patch.rankDepth !== undefined) {
    if (!(RANK_DEPTHS as readonly number[]).includes(patch.rankDepth)) {
      throw moduleError('invalid_input', `rankDepth must be one of ${RANK_DEPTHS.join(', ')}`)
    }
    next.rankDepth = patch.rankDepth
  }
  if (patch.geoEngines !== undefined) {
    for (const e of patch.geoEngines) {
      if (!(GEO_ENGINES as readonly string[]).includes(e)) throw moduleError('invalid_input', `unknown GEO engine "${e}" (one of ${GEO_ENGINES.join(', ')})`)
    }
    next.geoEngines = [...new Set(patch.geoEngines)]
  }
  if (patch.llmResponsesModel !== undefined) {
    if (patch.llmResponsesModel !== null && !MODEL.test(patch.llmResponsesModel)) {
      throw moduleError('invalid_input', 'llmResponsesModel must be a DataForSEO model name like gpt-4.1-mini, or null')
    }
    next.llmResponsesModel = patch.llmResponsesModel
  }
  if (next.geoEngines.includes('chat_gpt_responses') && next.llmResponsesModel === null) {
    throw moduleError('invalid_input', 'chat_gpt_responses needs llmResponsesModel (the model LLM Responses asks, e.g. gpt-4.1-mini)')
  }
  await data.put(SETTINGS_PATH, next)
  return next
}

/** True when `host` is the target domain or one of its subdomains (DNS labels, not text search). */
export function onDomain(host: string | null | undefined, target: string): boolean {
  if (!host) return false
  const h = host.toLowerCase().replace(/\.$/, '')
  return h === target || h.endsWith(`.${target}`)
}

/** The host of a URL, or null when it is not one. */
export function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return null
  }
}
