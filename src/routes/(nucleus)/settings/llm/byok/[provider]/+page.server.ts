import type { PageServerLoad } from './$types'
import { error, redirect } from '@sveltejs/kit'
import { isByokUiEnabled } from '$lib/server/settings/byok-ui'
import { loadLlmSettingsPage } from '$lib/server/settings/llm-page.server'

export const load: PageServerLoad = async (event) => {
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await event.parent()
  if (!isByokUiEnabled()) {
    throw redirect(302, '/settings/llm')
  }
  const provider = event.params.provider
  if (provider !== 'eurouter' && provider !== 'openrouter') {
    error(404, 'Unknown provider')
  }
  const data = await loadLlmSettingsPage(event)
  return {
    ...data,
    provider,
    providerData: data.providers[provider],
  }
}

export { actions } from '../../+page.server'
