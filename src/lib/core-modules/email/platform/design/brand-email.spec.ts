import { describe, expect, it } from 'vitest'
import { readBrandEmail, type BrandEmailDeps } from './brand-email'

const answer = {
  name: 'Ours',
  email: { background: '#ffffff', cardRadius: 28 },
  sections: [
    { id: 'logo', name: 'Logo', use: 'On top', html: '<table><tbody><tr><td><img src="asset:logo-email"></td></tr></tbody></table>' },
    { id: 'title', name: 'Title', use: 'The one title', html: '<table><tbody><tr><td>Hello</td></tr></tbody></table>' },
  ],
  emails: [{ id: 'news', sections: [{ part: 'logo', name: 'Logo', html: '<table><tbody><tr><td><img src="asset:logo-email"></td></tr></tbody></table>' }] }],
  colors: [{ value: '#000000' }, { value: '#ffc800', only: ['marker'] }, { value: '#eeeeee', only: [] }],
  rules: { always: [{ id: 'a', text: 'One button', about: '' }], never: [{ id: 'b', text: 'No bars', about: '' }] },
  voice: 'Plain words',
}

function deps(over: Partial<BrandEmailDeps> = {}) {
  const ran: string[] = []
  const kept: string[] = []
  const all: BrandEmailDeps = {
    available: async () => true,
    run: async (tool, input) => {
      ran.push(`${tool} ${JSON.stringify(input)}`)
      return tool === 'brand.design_get' ? answer : { name: 'logo-email', image: { mime: 'image/png', dataB64: Buffer.from('png').toString('base64') } }
    },
    keep: async ({ name, mime, bytes }) => {
      kept.push(`${name} ${mime} ${Buffer.from(bytes).toString()}`)
      return '/email/assets/1'
    },
    ...over,
  }
  return { all, ran, kept }
}

describe('the design system in the email studio', () => {
  it('is null without one, and asks Brand for nothing', async () => {
    const d = deps({ available: async () => false })
    expect(await readBrandEmail(d.all)).toBeNull()
    expect(d.ran).toEqual([])
  })

  it('takes over sections, the start of a new email, rules and voice', async () => {
    const out = (await readBrandEmail(deps().all))!
    expect(out.sections.map((s) => [s.key, s.name, s.description])).toEqual([['brand-logo', 'Logo', 'On top'], ['brand-title', 'Title', 'The one title']])
    expect(out.start.map((s) => s.key)).toEqual(['brand-logo'])
    expect(out).toMatchObject({ name: 'Ours', cardRadius: 28, reservedColors: ['#ffc800'], rules: { always: ['One button'], never: ['No bars'] }, voice: 'Plain words' })
  })

  it('keeps each picture once in the asset library and links to it there', async () => {
    const d = deps()
    const out = (await readBrandEmail(d.all))!
    expect(d.kept).toEqual(['logo-email image/png png'])
    expect(out.sections[0]!.html).toContain('src="/email/assets/1"')
    expect(JSON.stringify(out)).not.toContain('asset:')
  })

  it('says so when Brand cannot answer', async () => {
    await expect(readBrandEmail(deps({ run: async () => Promise.reject(new Error('no design system')) }).all)).rejects.toThrow('no design system')
  })
})
