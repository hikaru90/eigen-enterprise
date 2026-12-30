import { describe, expect, it } from 'vitest'
import { readBrandEmail, readBrandFonts, type BrandEmailDeps } from './brand-email'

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
  pictures: [{ use: 'asset:logo-email', kind: 'logo' }],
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

  it('names the logo its parts show, for the studio’s own layouts', async () => {
    expect((await readBrandEmail(deps().all))!.logo).toBe('/email/assets/1')
  })

  it('says so when Brand cannot answer', async () => {
    await expect(readBrandEmail(deps({ run: async () => Promise.reject(new Error('no design system')) }).all)).rejects.toThrow('no design system')
  })
})

describe('the design system’s own font files in a mail', () => {
  const file = (id: string, name: string, weight: string) => ({ id, kind: 'font', name, weight, style: 'normal', mime: 'font/woff2' })
  const list = { assets: [file('aaaaaaaa-1', 'Geist Serif', '100 900'), file('bbbbbbbb-2', 'Inter', '400'), file('cccccccc-3', 'Inter', '500 700'), { id: 'd', kind: 'logo', name: 'mark', weight: null, style: null }] }

  it('names every file of the families asked for, and brings each into the email library once', async () => {
    const library = new Map<string, string>()
    const read: unknown[] = []
    const all = {
      run: async (tool: string, input: unknown) => {
        if (tool === 'brand.design_asset_list') return list
        read.push(input)
        return { name: 'x', font: { mime: 'font/woff2', dataB64: Buffer.from('wOF2').toString('base64') } }
      },
      kept: async (name: string) => library.get(name) ?? null,
      keep: async ({ name }: { name: string }) => {
        library.set(name, `/api/mail/assets/${library.size + 1}`)
        return library.get(name)!
      },
    }
    const first = await readBrandFonts(['Inter'], all)
    expect(first).toEqual([{ family: 'Inter', faces: [
      { weight: '400', style: 'normal', unicodeRange: null, url: '/api/mail/assets/1', format: 'woff2' },
      { weight: '500 700', style: 'normal', unicodeRange: null, url: '/api/mail/assets/2', format: 'woff2' },
    ] }])
    expect(await readBrandFonts(['Inter'], all)).toEqual(first)
    expect(read).toEqual([{ name: 'bbbbbbbb-2' }, { name: 'cccccccc-3' }])
    expect(await readBrandFonts(['Other'], all)).toEqual([])
  })
})
