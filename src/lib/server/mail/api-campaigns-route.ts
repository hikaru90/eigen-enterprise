import type { RequestEvent } from '@sveltejs/kit'
import { json } from '@sveltejs/kit'
import { handleCampaignApi, type CampaignApiAction } from './api-campaigns'
import { campaignApiDeps } from './api-campaigns-store'

/**
 * One SvelteKit handler for every /api/mail/campaigns route — API keys only (docs/agents/send-mail.md).
 * A session cookie never sets locals.apiKeyAuth, so cookie callers get 401.
 */
export async function campaignRoute(event: RequestEvent, action: CampaignApiAction, withBody: boolean): Promise<Response> {
  const apiKey = event.locals.apiKeyAuth ?? null
  if (!apiKey || !event.locals.user) return json({ error: 'unauthorized' }, { status: 401 })
  let body: unknown
  if (withBody) {
    const raw = await event.request.text()
    if (raw.trim() !== '') {
      try {
        body = JSON.parse(raw)
      } catch {
        return json({ error: 'invalid_request', fields: { body: 'must be JSON' } }, { status: 400 })
      }
    }
  }
  const id = (event.params as { id?: string }).id
  const res = await handleCampaignApi(campaignApiDeps(event.locals.user.id), {
    apiKey,
    principalId: event.locals.user.id,
    action,
    ...(id ? { id } : {}),
    ...(body !== undefined ? { body } : {}),
    query: event.url.searchParams,
  })
  return json(res.body, { status: res.status, ...(res.headers ? { headers: res.headers } : {}) })
}
