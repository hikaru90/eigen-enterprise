import type { Guide, Today } from './progress'
import type { Answer, Locale } from './steps'
import { brandRequestError } from '../routes/brand/brand-errors'

/** The Guideline page's calls: each one a client of its brand.guide_* tool, failures in the one error shape. */

export type GuideChange = { answers?: Record<string, Answer>; today?: Record<string, Today>; confirmed?: Record<string, boolean> }
export type Suggested = { texts?: { text: string; verdict: string }[]; values?: string[]; scales?: Record<string, string> }

export type GuideApi = {
  save(change: GuideChange, leaving?: boolean): Promise<Guide>
  review(step: string): Promise<Guide>
  suggest(step: string, locale: Locale, sharpen?: boolean): Promise<Suggested>
  decide(step: string): Promise<Guide>
  reset(): Promise<Guide>
  addPicture(mime: string, dataB64: string): Promise<string>
}

export function guideApi(what: string, f: typeof fetch = fetch): GuideApi {
  async function call<T>(method: string, path: string, body?: unknown, keepalive = false): Promise<T> {
    const res = await f(`/api/brand/guide${path}`, { method, keepalive, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    if (!res.ok) throw brandRequestError(res.status, await res.text(), what)
    return (await res.json()) as T
  }
  return {
    save: (change, leaving = false) => call('PATCH', '', change, leaving),
    review: (step) => call('POST', '/review', { step }),
    suggest: (step, locale, sharpen = false) => call('POST', '/suggest', sharpen ? { step, locale, sharpen } : { step, locale }),
    decide: (step) => call('POST', '/decide', { step }),
    reset: () => call('DELETE', ''),
    addPicture: async (mime, dataB64) => (await call<{ pictureId: string }>('POST', '/pictures', { mime, dataB64 })).pictureId,
  }
}
