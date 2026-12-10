import { describe, expect, it } from 'vitest'
import { emailBrandFromCssVars } from '../templates/brand'
import { TemplateRenderError } from '../templates/render'
import { hasUnsubscribeLink, injectPreheader, renderCampaignMail, subjectVariables, withOverrides } from './render'

const brand = emailBrandFromCssVars(null, 'Kindred')
const origin = () => 'https://os.test'
const html = (body: string, subject = 'Hi {{ firstName | "there" }}') => ({
  template: { subject, format: 'html' as const, body, textBody: null },
  layout: null,
  brand,
})

describe('a campaign’s mail for one recipient (Owlery: renderCampaignHtmlForContact)', () => {
  it('fills the recipient’s variables and the unsubscribe link (Owlery: replaces {{unsubscribe_url}})', async () => {
    const out = await renderCampaignMail(
      { ...html('<p>Hi {{ firstName | "there" }}</p><a href="{{ unsubscribe_url }}">Unsubscribe</a>'), subject: null, preheader: null },
      { firstName: 'Ada', unsubscribe_url: 'https://os.test/mail/unsubscribe/tok?campaign=c1' },
      origin,
    )
    expect(out.subject).toBe('Hi Ada')
    expect(out.html).toContain('href="https://os.test/mail/unsubscribe/tok?campaign=c1"')
    expect(out.html).not.toContain('{{')
    expect(out.text).toContain('Hi Ada')
  })

  it('the campaign’s subject override wins and takes variables; missing ones are refused', async () => {
    const c = { ...html('<p>x {{ unsubscribe_url }}</p>'), subject: 'News for {{ firstName }}', preheader: null }
    expect((await renderCampaignMail(c, { firstName: 'Ada', unsubscribe_url: 'u' }, origin)).subject).toBe('News for Ada')
    await expect(renderCampaignMail(c, { unsubscribe_url: 'u' }, origin)).rejects.toBeInstanceOf(TemplateRenderError)
  })

  it('makes asset-library links absolute under the origin, like every template send (Owlery absolutize)', async () => {
    const path = `/api/mail/assets/${'a'.repeat(43)}`
    const out = await renderCampaignMail({ ...html(`<img src="${path}"><a href="{{ unsubscribe_url }}">x</a>`), subject: null, preheader: null }, { unsubscribe_url: 'u' }, origin)
    expect(out.html).toContain(`src="https://os.test${path}"`)
  })

  it('an empty override keeps the template’s subject', () => {
    expect(withOverrides({ template: html('x').template, subject: '  ', preheader: null }).subject).toBe('Hi {{ firstName | "there" }}')
  })

  it('puts the preview text first in the body of an html or MJML email, escaped', async () => {
    const out = await renderCampaignMail({ ...html('<p>Body {{ unsubscribe_url }}</p>'), subject: null, preheader: 'Sale <now>' }, { unsubscribe_url: 'u' }, origin)
    expect(out.html.indexOf('Sale &lt;now&gt;')).toBeLessThan(out.html.indexOf('Body'))
    expect(injectPreheader('<html><body class="x"><p>a</p></body></html>', 'Pre')).toBe(
      '<html><body class="x"><div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">Pre</div><p>a</p></body></html>',
    )
  })

  it('a builder (owl) email takes the preview text into its document', () => {
    const doc = { owl: 'v1', shell: '<html><body><!--owl:sections--></body></html>', sections: [], preheader: 'Old', slotValues: {} }
    const t = withOverrides({ template: { subject: 's', format: 'owl', body: JSON.stringify(doc), textBody: null }, subject: null, preheader: 'New' })
    expect(JSON.parse(t.body)).toMatchObject({ preheader: 'New', shell: doc.shell })
  })
})

describe('the unsubscribe-link rule (Owlery: campaignHasUnsubscribePlaceholder)', () => {
  it('accepts {{ unsubscribe_url }} and Owlery’s {{ owlery_unsubscribe_url }}, nothing else', () => {
    expect(hasUnsubscribeLink([{ name: 'unsubscribe_url' }])).toBe(true)
    expect(hasUnsubscribeLink([{ name: 'owlery_unsubscribe_url' }])).toBe(true)
    expect(hasUnsubscribeLink([{ name: 'firstName' }])).toBe(false)
  })

  it('reads the variables of a subject override', () => {
    expect(subjectVariables('Hi {{ firstName }}')).toEqual([{ name: 'firstName', required: true }])
    expect(subjectVariables(null)).toEqual([])
  })
})
