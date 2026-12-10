import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { DriveSideFileStore } from '$lib/ports/drive'
import type { TemplateRow } from '../store'
import { APP_DEFAULT_TOKENS, type EmailBrand } from '../templates/brand'
import { keyOwlSectionRoot } from '../templates/owl/section-library'
import { serializeOwlDoc, type OwlDoc } from '../templates/owl/studio'
import { MAIL_ASSET_ID, mailAssetPath } from './asset-urls'
import { MailDesignError, MailDesignService, sniffMailAssetType } from './service'
import { memoryMailDesignStore } from './store'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const PNG2 = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9, 9])
const WOFF2 = new TextEncoder().encode('wOF2xxxx')
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')

function memoryBlobs() {
  const files = new Map<string, Uint8Array>()
  const store: DriveSideFileStore = {
    put: async (bytes) => {
      const sha256 = createHash('sha256').update(bytes).digest('hex')
      files.set(sha256, bytes)
      return { sha256, size: bytes.byteLength }
    },
    get: async (sha) => {
      const b = files.get(sha)
      if (!b) throw new Error(`no blob ${sha}`)
      return b
    },
    remove: async (sha) => void files.delete(sha),
  }
  return { store, files }
}

const SECTION = `<table role="presentation" data-owl-component="heading" data-owl-role="section" data-owl-id="w3"><tbody><tr><td data-owl-id="w4"><h2 data-owl-id="w5" data-owl-slot="heading" data-owl-slot-type="text">Hello</h2></td></tr></tbody></table>`

function setup(templates: TemplateRow[] = []) {
  const blobs = memoryBlobs()
  const store = memoryMailDesignStore()
  const rows = [...templates]
  const base: EmailBrand = { source: 'app_default', companyName: 'Acme', tokens: { ...APP_DEFAULT_TOKENS } }
  const service = new MailDesignService({
    store,
    emailStore: {
      listTemplates: async () => rows,
      updateTemplate: async (id, patch) => {
        const i = rows.findIndex((r) => r.id === id)
        rows[i] = { ...rows[i]!, ...patch } as TemplateRow
        return rows[i]!
      },
    },
    blobs: async () => blobs.store,
    baseBrand: async () => base,
    origin: () => 'https://os.acme.com',
  })
  return { service, blobs, rows }
}

function owlRow(id: string, name: string, doc: OwlDoc): TemplateRow {
  return { id, name, subject: 'Hi', format: 'owl', body: serializeOwlDoc(doc), textBody: null, layoutId: null, sampleVariables: {}, description: null, tags: [], createdBy: 'u1', createdAt: new Date(), updatedAt: new Date() }
}

describe('sniffMailAssetType', () => {
  it('reads the type from the bytes, never the name', () => {
    expect(sniffMailAssetType(PNG)).toBe('image/png')
    expect(sniffMailAssetType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg')
    expect(sniffMailAssetType(new TextEncoder().encode('GIF89a..'))).toBe('image/gif')
    expect(sniffMailAssetType(new TextEncoder().encode('RIFF....WEBPVP8 '))).toBe('image/webp')
    expect(sniffMailAssetType(WOFF2)).toBe('font/woff2')
    expect(sniffMailAssetType(SVG)).toBeNull()
  })
})

describe('the email asset library', () => {
  it('stores a file under an unguessable id, with its path and public URL', async () => {
    const { service, blobs } = setup()
    const a = await service.uploadAsset({ kind: 'logo', name: 'Logo', filename: 'logo.png', bytes: PNG }, 'u1')
    expect(a.id).toMatch(MAIL_ASSET_ID)
    expect(a).toMatchObject({ kind: 'logo', name: 'Logo', mime: 'image/png', size: PNG.length, path: mailAssetPath(a.id), url: `https://os.acme.com/api/mail/assets/${a.id}` })
    expect(blobs.files.size).toBe(1)
    expect((await service.readAsset(a.id))!.bytes).toEqual(PNG)
    expect(await service.readAsset('x'.repeat(43))).toBeNull()
  })

  it('the same bytes again give the same asset', async () => {
    const { service } = setup()
    const a = await service.uploadAsset({ kind: 'image', filename: 'a.png', bytes: PNG }, 'u1')
    const b = await service.uploadAsset({ kind: 'image', filename: 'b.png', bytes: PNG }, 'u2')
    expect(b.id).toBe(a.id)
    expect(b.created).toBe(false)
    expect(await service.listAssets()).toHaveLength(1)
  })

  it('refuses SVG, wrong kinds, empty and oversized files — saying why', async () => {
    const { service } = setup()
    await expect(service.uploadAsset({ kind: 'image', filename: 'x.svg', bytes: SVG }, 'u1')).rejects.toThrow(/PNG, JPEG, GIF or WebP/)
    await expect(service.uploadAsset({ kind: 'font', filename: 'x.png', bytes: PNG }, 'u1')).rejects.toThrow(/WOFF2/)
    await expect(service.uploadAsset({ kind: 'image', filename: 'x.png', bytes: new Uint8Array() }, 'u1')).rejects.toThrow(/empty/)
    const big = new Uint8Array(5 * 1024 * 1024 + 1)
    big.set(PNG)
    await expect(service.uploadAsset({ kind: 'image', filename: 'x.png', bytes: big }, 'u1')).rejects.toThrow(/at most 5 MB/)
    await expect(service.uploadAsset({ kind: 'video', filename: 'x.png', bytes: PNG }, 'u1')).rejects.toBeInstanceOf(MailDesignError)
  })

  it('replacing a file keeps the address and drops the old bytes', async () => {
    const { service, blobs } = setup()
    const a = await service.uploadAsset({ kind: 'image', filename: 'a.png', bytes: PNG }, 'u1')
    const b = await service.updateAsset(a.id, { name: 'Hero', file: { filename: 'hero.png', bytes: PNG2 } })
    expect(b).toMatchObject({ id: a.id, name: 'Hero', filename: 'hero.png' })
    expect(blobs.files.size).toBe(1)
    expect((await service.readAsset(a.id))!.bytes).toEqual(PNG2)
  })

  it('refuses to delete a file an email links to, unless forced', async () => {
    const doc: OwlDoc = { owl: 'v1', shell: '<html><body></body></html>', sections: [], slotValues: {} }
    const { service, rows } = setup()
    const a = await service.uploadAsset({ kind: 'image', filename: 'a.png', bytes: PNG }, 'u1')
    rows.push(owlRow('t1', 'Spring sale', { ...doc, slotValues: { w5: mailAssetPath(a.id) } }))
    await expect(service.deleteAsset(a.id)).rejects.toThrow(/used by Spring sale/)
    await expect(service.deleteAsset(a.id, true)).resolves.toEqual({ id: a.id, usedBy: ['Spring sale'] })
    expect(await service.listAssets()).toEqual([])
  })
})

describe('saved sections', () => {
  it('saves builder HTML keyed to the section, lists its slots and the emails that took it', async () => {
    const { service, rows } = setup()
    const s = await service.saveSection({ name: 'Big heading', description: 'Our hero heading', html: SECTION }, 'u1')
    expect(s.html).toContain(`data-owl-component="${s.id}"`)
    expect(s.slots).toEqual([{ name: 'heading', type: 'text' }])
    rows.push(owlRow('t1', 'Welcome', { owl: 'v1', shell: '<html><body><!--owl:sections--></body></html>', sections: [{ id: 's1', key: s.id, label: 'Big heading', html: s.html }], slotValues: { w5: 'Welcome!' } }))
    expect((await service.listSections())[0]!.usedBy).toEqual([{ id: 't1', name: 'Welcome' }])
  })

  it('refuses html that is not one builder section', async () => {
    const { service } = setup()
    await expect(service.saveSection({ name: 'x', html: '<p>plain</p>' }, 'u1')).rejects.toThrow(/builder HTML/)
    await expect(service.saveSection({ name: ' ', html: SECTION }, 'u1')).rejects.toThrow(/name/)
  })

  it('reapplies a changed section to the emails that took it, keeping their copy', async () => {
    const { service, rows } = setup()
    const s = await service.saveSection({ name: 'Heading', html: SECTION }, 'u1')
    rows.push(owlRow('t1', 'Welcome', { owl: 'v1', shell: '<html><body><!--owl:sections--></body></html>', sections: [{ id: 's1', key: s.id, label: 'Heading', html: s.html }], slotValues: { w5: 'Welcome!' } }))
    await service.saveSection({ id: s.id, name: 'Heading', html: keyOwlSectionRoot(SECTION, s.id).replace('<h2 ', '<h2 style="color:#ff0000;" ') }, 'u1')
    const out = await service.reapplySection(s.id)
    expect(out.updated).toEqual([{ id: 't1', name: 'Welcome', sections: 1 }])
    const body = JSON.parse(rows[0]!.body) as OwlDoc
    expect(body.sections[0]!.html).toContain('color:#ff0000')
    expect(Object.values(body.slotValues)).toEqual(['Welcome!'])
  })

  it('deleting a section leaves the emails’ copies alone and says where it stays', async () => {
    const { service, rows } = setup()
    const s = await service.saveSection({ name: 'Heading', html: SECTION }, 'u1')
    rows.push(owlRow('t1', 'Welcome', { owl: 'v1', shell: '<html><body><!--owl:sections--></body></html>', sections: [{ id: 's1', key: s.id, label: 'Heading', html: s.html }], slotValues: {} }))
    await expect(service.deleteSection(s.id)).resolves.toEqual({ id: s.id, keptIn: ['Welcome'] })
    expect(rows[0]!.body).toContain(s.id)
  })
})

describe('the email design on top of the Brand', () => {
  it('sets values, follows the Brand again with null, and checks every value', async () => {
    const { service } = setup()
    const d = await service.updateDesign({ tokens: { primary: '#F60', radius: '8px' }, notes: '# Voice\nWarm.' }, 'u1')
    expect(d.emailTokens).toEqual({ primary: '#ff6600', radius: '8px' })
    expect(d.tokens.primary).toBe('#ff6600')
    expect(d.brandTokens.primary).toBe(APP_DEFAULT_TOKENS.primary)
    expect((await service.brand()).emailDesign).toEqual(['primary', 'radius'])
    const back = await service.updateDesign({ tokens: { primary: null } }, 'u1')
    expect(back.emailTokens).toEqual({ radius: '8px' })
    expect(back.notes).toBe('# Voice\nWarm.')
    await expect(service.updateDesign({ tokens: { primary: 'red' } }, 'u1')).rejects.toThrow(/hex colour/)
    await expect(service.updateDesign({ tokens: { font: 'x;}<style>' } }, 'u1')).rejects.toThrow(/font stack/)
    await expect(service.updateDesign({ tokens: { shadow: '1px' } }, 'u1')).rejects.toThrow(/not an email design token/)
  })

  it('accepts what the admin picks from a proposal and closes it', async () => {
    const { service } = setup()
    await service.propose({ sourceUrl: 'https://acme.com/', tokens: { primary: '#0a2540', font: "'Inter', Arial, sans-serif" }, notes: '# Voice', assetIds: [], at: '2026-12-10T12:00:00.000Z' }, 'u1')
    expect((await service.design()).proposal?.sourceUrl).toBe('https://acme.com/')
    await expect(service.acceptProposal({ tokens: ['radius'], notes: false }, 'u1')).rejects.toThrow(/no value for radius/)
    const d = await service.acceptProposal({ tokens: ['primary'], notes: true }, 'u1')
    expect(d.emailTokens).toEqual({ primary: '#0a2540' })
    expect(d.notes).toBe('# Voice')
    expect(d.proposal).toBeNull()
    await expect(service.acceptProposal({ tokens: [], notes: true }, 'u1')).rejects.toThrow(/no website proposal/)
  })
})
