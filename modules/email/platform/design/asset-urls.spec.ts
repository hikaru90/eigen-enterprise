import { describe, expect, it } from 'vitest'
import {
  absolutizeMailAssetUrls,
  hasMailAssetUrls,
  mailAssetIdsIn,
  mailAssetPath,
  mailAssetUrl,
  normalizeMailAssetSrc,
  relativizeMailAssetUrls,
} from './asset-urls'

// Ported from Owlery's design-asset-urls.test.ts and absolutize-email-urls.test.ts (paths: /api/mail/assets).
const ID = 'A'.repeat(43)
const ID2 = 'b_-'.repeat(14) + 'c'

describe('mailAssetPath / mailAssetUrl', () => {
  it('builds the root-relative path', () => {
    expect(mailAssetPath(ID)).toBe(`/api/mail/assets/${ID}`)
  })
  it('prefixes an origin, with or without its trailing slash', () => {
    expect(mailAssetUrl(ID, 'https://mail.example.com')).toBe(`https://mail.example.com/api/mail/assets/${ID}`)
    expect(mailAssetUrl(ID, 'https://mail.example.com/')).toBe(`https://mail.example.com/api/mail/assets/${ID}`)
  })
})

describe('relativizeMailAssetUrls', () => {
  it('strips hosts from asset URLs', () => {
    expect(
      relativizeMailAssetUrls(`<img src="http://localhost:5173/api/mail/assets/${ID}" /><img src="https://prod.example/api/mail/assets/${ID2}" />`),
    ).toBe(`<img src="/api/mail/assets/${ID}" /><img src="/api/mail/assets/${ID2}" />`)
  })
  it('leaves other absolute URLs alone', () => {
    const html = '<img src="https://cdn.example/logo.png" />'
    expect(relativizeMailAssetUrls(html)).toBe(html)
  })
})

describe('absolutizeMailAssetUrls', () => {
  const base = 'https://mail.example.com'
  it('absolutizes relative paths in src and href', () => {
    expect(absolutizeMailAssetUrls(`<img src="/api/mail/assets/${ID}" /><a href='/api/mail/assets/${ID2}'>`, base)).toBe(
      `<img src="https://mail.example.com/api/mail/assets/${ID}" /><a href='https://mail.example.com/api/mail/assets/${ID2}'>`,
    )
  })
  it('moves absolute URLs of another host onto the base', () => {
    expect(absolutizeMailAssetUrls(`<img src="http://localhost:5173/api/mail/assets/${ID}" />`, base)).toBe(
      `<img src="https://mail.example.com/api/mail/assets/${ID}" />`,
    )
  })
  it('rewrites background-image url() forms', () => {
    expect(absolutizeMailAssetUrls(`style="background-image:url(/api/mail/assets/${ID})"`, base)).toBe(
      `style="background-image:url(https://mail.example.com/api/mail/assets/${ID})"`,
    )
    expect(absolutizeMailAssetUrls(`style="background-image:url('http://old.example/api/mail/assets/${ID}')"`, base)).toBe(
      `style="background-image:url('https://mail.example.com/api/mail/assets/${ID}')"`,
    )
  })
  it('a bare path (an image slot value) becomes absolute too', () => {
    expect(absolutizeMailAssetUrls(`/api/mail/assets/${ID}`, base)).toBe(`https://mail.example.com/api/mail/assets/${ID}`)
  })
  it('leaves text without assets unchanged', () => {
    const html = '<p>/api/mail/send is not an asset</p>'
    expect(absolutizeMailAssetUrls(html, base)).toBe(html)
    expect(hasMailAssetUrls(html)).toBe(false)
  })
})

describe('mailAssetIdsIn', () => {
  it('lists each linked asset once', () => {
    expect(mailAssetIdsIn(`<img src="/api/mail/assets/${ID}"><img src="https://x.io/api/mail/assets/${ID}"><i style="url(/api/mail/assets/${ID2})">`)).toEqual([ID, ID2])
  })
})

describe('normalizeMailAssetSrc', () => {
  it('wraps a bare asset id as its path; leaves paths and URLs alone', () => {
    expect(normalizeMailAssetSrc(ID)).toBe(`/api/mail/assets/${ID}`)
    expect(normalizeMailAssetSrc(`/api/mail/assets/${ID}`)).toBe(`/api/mail/assets/${ID}`)
    expect(normalizeMailAssetSrc('https://cdn.example/logo.png')).toBe('https://cdn.example/logo.png')
  })
})
