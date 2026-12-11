import type { Actions, PageServerLoad } from './$types'
import { emailPlatform, mailWebhooks } from '../../../../../lib/core-modules/email/platform/service'
import { act, field, requireAdmin, requireMember } from '../access.server'

/**
 * Email › Setup › Webhooks (Owlery's Webhooks, 2026-12-10): the endpoints the company's own systems registered
 * to hear about its mail, each with the events it gets; adding one (email.webhook_create) shows its signing
 * secret once right away (the person adding it is at their keyboard: email.webhook_secret_reveal).
 */
export const load: PageServerLoad = async ({ locals }) => {
  await requireMember(locals)
  const webhooks = mailWebhooks()
  return {
    webhooks: await webhooks.listEndpoints(),
    events: webhooks.subscribableEvents().map((e) => ({ type: e.type, group: e.group })),
    domains: (await emailPlatform().store.listDomains()).map((d) => d.name),
  }
}

export const actions: Actions = {
  create: async ({ locals, request }) => {
    const me = await requireAdmin(locals)
    const form = await request.formData()
    const url = field(form, 'url')
    const description = field(form, 'description')
    const eventTypes = form.getAll('eventTypes').filter((v): v is string => typeof v === 'string')
    const domains = form.getAll('domains').filter((v): v is string => typeof v === 'string')
    return act('create', 'Adding a webhook', async () => {
      const webhooks = mailWebhooks()
      const created = await webhooks.createEndpoint({ url, description: description || null, eventTypes, domains }, me.userId)
      return { id: created.id, url: created.url, secret: await webhooks.revealSecret(created.id) }
    })
  },
}
