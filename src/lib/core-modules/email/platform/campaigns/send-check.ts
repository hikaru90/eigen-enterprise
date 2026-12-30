/**
 * Before an email goes to a list: who gets it, and what still has to happen first, read from the email itself
 * (structure only: links, pictures, texts that still say what belongs there, variables, the sender). The studio's
 * "Send…" shows it; email.template_send_check is the same for the agent and the CLI. Server only (linkedom).
 */
import { m } from '$lib/paraglide/messages.js'
import type { EmailPlatform } from '../service'
import { readOwlDoc } from '../templates/owl/doc-schema'
import { OWL } from '../templates/owl/format'
import { parseFragment, walkElements, type Element } from '../templates/owl/parser'
import { EXAMPLE, PLACEHOLDER_LINK, PLACEHOLDER_PICTURES } from '../templates/owl/sections'
import type { OwlDoc } from '../templates/owl/studio'
import { TemplateError } from '../templates/service'
import { hasUnsubscribeLink } from './render'
import { CampaignError } from './service'

export const SEND_CHECKS = ['texts', 'pictures', 'links', 'descriptions', 'variables', 'unsubscribe', 'sender'] as const
export type SendCheckKey = (typeof SEND_CHECKS)[number]
export type SendCheckItem = {
  key: SendCheckKey
  /** ok; warn = it may go out like this; stop = it cannot be sent before this is done. */
  state: 'ok' | 'warn' | 'stop'
  text: string
  /** Where in the email (section id and element id), for a jump to it. */
  at: Array<{ sectionId: string; owlId: string | null }>
}
export type SendCheck = { audience: number; from: string | null; items: SendCheckItem[]; ready: boolean }

/** What one element shows: its slot value, else what the section says. */
function elementsOf(doc: OwlDoc): Array<{ sectionId: string; el: Element; value: string | undefined }> {
  return doc.sections.flatMap((s) =>
    parseFragment(s.html).flatMap((node) => {
      const root = node as unknown as Element
      return [...(root.nodeType === 1 ? [root] : []), ...walkElements(node)].map((el) => {
        const id = el.getAttribute(OWL.id)
        const name = el.getAttribute(OWL.slot)
        const raw = (id ? doc.slotValues[id] : undefined) ?? (name ? doc.slotValues[name] : undefined)
        return { sectionId: s.id, el, value: typeof raw === 'string' ? raw : undefined }
      })
    }),
  )
}

/** The words of a text beside its placeholders, for comparing it with its example. */
const words = (text: string) => text.replace(/\{\{[^{}]*\}\}/g, '').replace(/\s+/g, ' ').replace(/^[\s,]+|[\s,]+$/g, '')

/** What the email itself still needs. */
export function emailFindings(doc: OwlDoc): Record<'texts' | 'pictures' | 'links' | 'descriptions', SendCheckItem['at']> {
  const out: ReturnType<typeof emailFindings> = { texts: [], pictures: [], links: [], descriptions: [] }
  for (const { sectionId, el, value } of elementsOf(doc)) {
    const at = { sectionId, owlId: el.getAttribute(OWL.id) }
    const tag = el.tagName.toLowerCase()
    const example = el.getAttribute(EXAMPLE)
    if (example !== null && words(value ?? el.textContent ?? '') === words(example)) out.texts.push(at)
    if (tag === 'img') {
      const src = (value ?? el.getAttribute('src') ?? '').trim()
      if (!src || src.startsWith(PLACEHOLDER_PICTURES)) out.pictures.push(at)
      else if (!el.getAttribute('alt')?.trim()) out.descriptions.push(at)
    }
    if (tag === 'a') {
      const href = (value ?? el.getAttribute('href') ?? '').trim()
      if (!href || href === '#' || href === PLACEHOLDER_LINK) out.links.push(at)
    }
  }
  return out
}

/** The address mail goes out from (`from`, else the default) and why it cannot, if so. */
async function senderState(p: EmailPlatform, from: string | null): Promise<{ from: string | null; problem: string | null }> {
  if (!(await p.owlery.isConfigured())) return { from: null, problem: m.email_send_check_sender_none() }
  const senders = await p.listSenders()
  const sender = from ? senders.find((s) => s.address === from.trim().toLowerCase()) : senders.find((s) => s.isDefault)
  if (!sender) return { from, problem: from ? m.email_send_check_sender_unknown({ address: from }) : m.email_send_check_sender_none() }
  if (sender.isDefault) return { from: sender.address, problem: null }
  const check = await p.store.checkSender(sender.address)
  return { from: sender.address, problem: check.ok ? null : check.reason }
}

export async function sendCheck(p: EmailPlatform, input: { templateId: string; listIds: string[]; from?: string | null }): Promise<SendCheck> {
  const t = await p.templates.getTemplate(input.templateId)
  if (t.format !== 'owl') throw new TemplateError(m.email_send_check_builder_only({ name: t.name }))
  const read = readOwlDoc(t.body)
  if (!read.ok) throw new TemplateError(m.email_builder_doc_of_broken({ name: t.name, reason: read.reason }))
  const found = emailFindings(read.doc)
  const variables = await p.templates.variablesOf(t)
  // What everybody on a list has: an address and an unsubscribe link. A name or a field of their own can be missing;
  // a person without it is left out, so it is worth a fallback.
  const open = variables.filter((v) => v.required && v.name !== 'email' && !hasUnsubscribeLink([v])).map((v) => v.name)
  const [audience, sender] = await Promise.all([p.campaigns.audienceOf(input.listIds), senderState(p, input.from ?? null)])
  const item = (key: SendCheckKey, bad: 'warn' | 'stop', problem: string | null, ok: string, at: SendCheckItem['at'] = []): SendCheckItem => ({
    key,
    state: problem === null ? 'ok' : bad,
    text: problem ?? ok,
    at,
  })
  const counted = (at: unknown[], one: () => string, many: (count: number) => string) => (at.length === 0 ? null : at.length === 1 ? one() : many(at.length))
  const items = [
    item('texts', 'stop', counted(found.texts, m.email_send_check_texts_one, (count) => m.email_send_check_texts_other({ count })), m.email_send_check_texts_ok(), found.texts),
    item('pictures', 'stop', counted(found.pictures, m.email_send_check_pictures_one, (count) => m.email_send_check_pictures_other({ count })), m.email_send_check_pictures_ok(), found.pictures),
    item('links', 'stop', counted(found.links, m.email_send_check_links_one, (count) => m.email_send_check_links_other({ count })), m.email_send_check_links_ok(), found.links),
    item('descriptions', 'warn', counted(found.descriptions, m.email_send_check_descriptions_one, (count) => m.email_send_check_descriptions_other({ count })), m.email_send_check_descriptions_ok(), found.descriptions),
    item('variables', 'warn', open.length > 0 ? m.email_send_check_variables({ names: open.join(', ') }) : null, m.email_send_check_variables_ok()),
    item('unsubscribe', 'stop', hasUnsubscribeLink(variables) ? null : m.email_send_check_unsubscribe(), m.email_send_check_unsubscribe_ok()),
    item('sender', 'stop', sender.problem, m.email_send_check_sender_ok({ address: sender.from ?? '' })),
  ]
  return { audience, from: sender.from, items, ready: audience > 0 && items.every((i) => i.state !== 'stop') }
}

export type EmailUse = { state: 'draft' | 'scheduled' | 'sending' | 'sent' | 'flow' | 'confirmation'; /** People get it as it is now: a change goes out at once. */ live: boolean }

/** Where each builder email is in use, for the start page's pictures and for when the editor may save by itself. */
export async function emailUses(p: EmailPlatform): Promise<(templateId: string) => EmailUse> {
  const [campaigns, flows, lists] = await Promise.all([p.campaigns.uses(), p.audience.templatesInActiveFlows(), p.audience.listLists()])
  const confirming = new Set(lists.filter((l) => l.doubleOptIn && l.doiTemplateId).map((l) => l.doiTemplateId))
  return (id) => {
    const states = campaigns.get(id) ?? []
    if (states.some((s) => s === 'running' || s === 'paused')) return { state: 'sending', live: true }
    if (states.includes('scheduled')) return { state: 'scheduled', live: true }
    if (flows.has(id)) return { state: 'flow', live: true }
    if (confirming.has(id)) return { state: 'confirmation', live: true }
    return { state: states.includes('sent') ? 'sent' : 'draft', live: false }
  }
}

/** Sends a builder email to lists, now or at a time: a campaign underneath, so its results are where every campaign's are. */
export async function sendEmailToLists(
  p: EmailPlatform,
  input: { templateId: string; listIds: string[]; from: string | null; at: Date | null },
  by: { principalId: string },
): Promise<{ campaignId: string }> {
  const check = await sendCheck(p, input)
  const stop = check.items.find((i) => i.state === 'stop')
  if (stop) throw new CampaignError(stop.text)
  if (check.audience === 0) throw new CampaignError(m.email_campaign_err_no_audience())
  const states = (await p.campaigns.uses()).get(input.templateId) ?? []
  if (states.some((s) => s === 'scheduled' || s === 'running' || s === 'paused')) throw new CampaignError(m.email_send_already())
  const t = await p.templates.getTemplate(input.templateId)
  const draft = await p.campaigns.create({ name: t.name, templateId: t.id, listIds: input.listIds, fromAddress: input.from }, { principalId: by.principalId, via: 'ui' })
  try {
    await p.campaigns.schedule(draft.id, input.at, by)
  } catch (err) {
    // Nothing went out: the draft made for this send goes with it, the email stays.
    await p.campaigns.delete(draft.id, by)
    throw err
  }
  return { campaignId: draft.id }
}
