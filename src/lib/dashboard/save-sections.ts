import type { SectionPrefs } from './sections'
import { deserialize } from '$app/forms'

/**
 * Saves a person's dashboard sections: the dashboard's ?/setSections action, which runs
 * dashboard.set_sections as them. Fails loud with the tool's sentence.
 */
export async function saveSections(fetcher: typeof fetch, prefs: SectionPrefs): Promise<void> {
  const body = new FormData()
  body.set('sections', JSON.stringify(prefs))
  const res = await fetcher('/?/setSections', { method: 'POST', body, headers: { 'x-sveltekit-action': 'true' } })
  const result = deserialize(await res.text())
  if (result.type === 'success') return
  if (result.type === 'failure') {
    const error = (result.data as { error?: unknown } | undefined)?.error
    throw new Error(typeof error === 'string' ? error : `the server answered ${result.status}`)
  }
  throw new Error(result.type === 'error' ? String((result.error as { message?: string })?.message ?? result.error) : `unexpected ${result.type}`)
}
