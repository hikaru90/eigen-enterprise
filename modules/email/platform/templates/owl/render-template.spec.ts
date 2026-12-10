import { describe, expect, it } from 'vitest'
import { APP_DEFAULT_TOKENS } from '../brand'
import { newOwlDoc } from './library'
import { renderOwlTemplate } from './render-template'
import { starterByKey } from './starters'
import { emptyOwlDoc, newSectionId, type OwlDoc } from './studio'
import { defaultOwlShell } from './studio-server'

const tokens = { ...APP_DEFAULT_TOKENS, primary: '#c45c26' }

function doc(): OwlDoc {
  const d = emptyOwlDoc(defaultOwlShell(), 'Hi {{ firstName | "there" }}')
  for (const key of ['text', 'cta-button', 'footer-legal']) {
    d.sections.push({ id: newSectionId(), key, label: key, html: starterByKey(key)!.html })
  }
  d.slotValues = {
    text: 'Hello **{{ firstName | "friend" }}**, see {{ offer }}',
    cta_url: '{{ link }}',
  }
  return d
}

describe('renderOwlTemplate (an owl template with eigenEnterprise variables and the brand)', () => {
  it('fills the variables after the pipeline: escaped, fallbacks honoured, in text slots, links and the preheader', async () => {
    const out = await renderOwlTemplate(doc(), { firstName: 'Ada <3', offer: 'A & B', link: 'https://x.io/?a=1&b="2"', unsubscribe_url: 'https://os.test/u/t' }, tokens)
    expect(out.missing).toEqual([])
    expect(out.html).toMatch(/Hello <strong[^>]*>Ada &lt;3<\/strong>, see A &amp; B/)
    expect(out.html).toContain('href="https://x.io/?a=1&amp;b=&quot;2&quot;"')
    expect(out.html).toContain('href="https://os.test/u/t"')
    expect(out.html).toContain('Hi Ada &lt;3')
    expect(out.html).not.toContain('eeph')
  })

  it('reports missing variables and leaves them visible as written', async () => {
    const out = await renderOwlTemplate(doc(), {}, tokens)
    expect(out.missing.sort()).toEqual(['link', 'offer', 'unsubscribe_url'])
    expect(out.html).toMatch(/Hello <strong[^>]*>friend<\/strong>/)
    expect(out.html).toContain('{{ offer }}')
    expect(out.html).toContain('href="{{ unsubscribe_url }}"')
  })

  it('takes colours from the brand and does not flag the unsubscribe placeholder as missing', async () => {
    const out = await renderOwlTemplate(doc(), { link: 'https://x.io', unsubscribe_url: 'https://u', offer: 'o' }, tokens)
    expect(out.html).toContain('background-color:#c45c26')
    expect(out.issues.some((i) => i.code === 'lint.unsubscribe-missing')).toBe(false)
    expect(out.issues.some((i) => i.code === 'token.unresolved')).toBe(false)
  })

  it('answers each section’s slots and rendered root for the builder', async () => {
    const d = doc()
    const out = await renderOwlTemplate(d, {}, tokens)
    expect(Object.keys(out.sectionSlots)).toEqual(d.sections.map((s) => s.id))
    expect(out.sectionHtml[d.sections[1]!.id]).toContain('data-owl-component="cta-button"')
  })

  it('renders a new email from the library as it comes', async () => {
    const out = await renderOwlTemplate(newOwlDoc(tokens), { unsubscribe_url: 'https://u' }, tokens)
    expect(out.missing).toEqual([])
    expect(out.html).toMatch(/^<!doctype html>/i)
  })
})
