import { describe, expect, it, vi } from 'vitest'
import type { EmailPlatform } from '../service'
import { APP_DEFAULT_TOKENS } from '../templates/brand'
import { newOwlDoc } from '../templates/owl/library'
import { serializeOwlDoc, type OwlDoc } from '../templates/owl/studio'
import { emailFindings, emailUses, sendCheck, sendEmailToLists } from './send-check'

const doc = (html: string, slotValues: OwlDoc['slotValues'] = {}): OwlDoc => ({ owl: 'v1', shell: '<html><body><!--owl:sections--></body></html>', sections: [{ id: 's', key: 'x', label: 'X', html }], preheader: '', slotValues })
const text = (inner: string) => `<div><p data-owl-id="w1" data-owl-slot="t" data-owl-slot-type="text" data-owl-example="One clear sentence">${inner}</p></div>`

describe('what an email still needs', () => {
  it('a text that is still the example, also with a name in front', () => {
    expect(emailFindings(doc(text('One clear sentence'))).texts).toEqual([{ sectionId: 's', owlId: 'w1' }])
    expect(emailFindings(doc(text('One clear sentence'), { w1: 'Ours' })).texts).toEqual([])
    expect(emailFindings(doc(text('One clear sentence'), { w1: '{{ firstName }}, One clear sentence' })).texts).toHaveLength(1)
  })

  it('stand-in pictures, missing descriptions, links without an address', () => {
    const found = emailFindings(doc('<div><img data-owl-id="w1" src="https://placehold.co/1x1"><img data-owl-id="w2" src="/api/mail/assets/a" alt=""><img data-owl-id="w3" src="/b" alt="Us"><a data-owl-id="w4" href="https://example.com">x</a><a data-owl-id="w5" href="{{ unsubscribe_url }}">y</a></div>'))
    expect(found.pictures.map((a) => a.owlId)).toEqual(['w1'])
    expect(found.descriptions.map((a) => a.owlId)).toEqual(['w2'])
    expect(found.links.map((a) => a.owlId)).toEqual(['w4'])
  })
})

function platform(over: { body?: OwlDoc; states?: string[]; audience?: number; variables?: Array<{ name: string; required: boolean }>; scheduleFails?: boolean } = {}) {
  const body = over.body ?? doc('<div><p data-owl-id="w1">Hi</p></div>')
  const campaigns = {
    audienceOf: vi.fn(async () => over.audience ?? 2),
    uses: async () => new Map([['t1', over.states ?? []]]),
    create: vi.fn(async () => ({ id: 'c1' })),
    schedule: vi.fn(async () => {
      if (over.scheduleFails) throw new Error('no')
    }),
    delete: vi.fn(async () => {}),
  }
  const p = {
    owlery: { isConfigured: async () => true },
    listSenders: async () => [{ address: 'hi@acme.test', isDefault: true }],
    store: { checkSender: async () => ({ ok: true }) },
    templates: {
      getTemplate: async () => ({ id: 't1', name: 'News', format: 'owl', body: serializeOwlDoc(body) }),
      variablesOf: async () => over.variables ?? [{ name: 'unsubscribe_url', required: true }],
    },
    campaigns,
    audience: { templatesInActiveFlows: async () => new Set(['f1']), listLists: async () => [{ doubleOptIn: true, doiTemplateId: 'd1' }] },
  } as unknown as EmailPlatform
  return { p, campaigns }
}
const input = { templateId: 't1', listIds: ['l1'], from: null, at: null }

describe('sending from the studio', () => {
  it('is ready when everything is there; a new email is not', async () => {
    await expect(sendCheck(platform().p, input)).resolves.toMatchObject({ audience: 2, from: 'hi@acme.test', ready: true })
    const fresh = await sendCheck(platform({ body: newOwlDoc(APP_DEFAULT_TOKENS, null, { layout: 'news' }) }).p, input)
    expect(fresh.ready).toBe(false)
    expect(fresh.items.filter((i) => i.state === 'stop').map((i) => i.key)).toEqual(['texts', 'pictures', 'links'])
  })

  it('warns about a field some people do not have, and stops without a way out', async () => {
    const check = await sendCheck(platform({ variables: [{ name: 'firstName', required: true }] }).p, input)
    expect(check.items.find((i) => i.key === 'variables')?.state).toBe('warn')
    expect(check.items.find((i) => i.key === 'unsubscribe')?.state).toBe('stop')
  })

  it('makes a campaign and schedules it; a send that fails leaves none behind', async () => {
    const good = platform()
    await expect(sendEmailToLists(good.p, input, { principalId: 'u' })).resolves.toEqual({ campaignId: 'c1' })
    expect(good.campaigns.schedule).toHaveBeenCalledWith('c1', null, { principalId: 'u' })
    const bad = platform({ scheduleFails: true })
    await expect(sendEmailToLists(bad.p, input, { principalId: 'u' })).rejects.toThrow('no')
    expect(bad.campaigns.delete).toHaveBeenCalledWith('c1', { principalId: 'u' })
  })

  it('refuses nobody to send to, gaps, and a second send while one is on its way', async () => {
    for (const over of [{ audience: 0 }, { variables: [] }, { states: ['scheduled'] }]) {
      const { p, campaigns } = platform(over)
      await expect(sendEmailToLists(p, input, { principalId: 'u' })).rejects.toThrow()
      expect(campaigns.create).not.toHaveBeenCalled()
    }
  })

  it('knows where an email is in use', async () => {
    const use = await emailUses(platform({ states: ['sent'] }).p)
    expect([use('t1'), use('f1'), use('d1'), use('x')]).toEqual([
      { state: 'sent', live: false },
      { state: 'flow', live: true },
      { state: 'confirmation', live: true },
      { state: 'draft', live: false },
    ])
  })
})
