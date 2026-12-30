import { z } from 'zod'
import type { EmailFontFamily } from '../templates/email-fonts'
import type { StarterComponent } from '../templates/owl/starters'

/**
 * The company's design system for emails (Brand › Design system, brand.design_get { for: 'email' }) as the
 * studio uses it: its email parts come first in the section library, a new email starts from its email layout,
 * and the builder's AI follows its rules and voice. The Brand module owns all of it; email reads it through the
 * kernel. A company whose design system has no email parts keeps the studio's own sections, which already wear
 * the brand's colours and fonts.
 */
export type BrandEmail = {
  /** The design system's name, for the Design tab. */
  name: string
  sections: StarterComponent[]
  /** What a new email starts with, top to bottom; empty when there is no email layout. */
  start: StarterComponent[]
  cardRadius: number | null
  rules: { always: string[]; never: string[] }
  voice: string | null
  /** Colours the design system keeps for one use (a marker, a badge): no section gets them as its background. */
  reservedColors: string[]
  /** The logo its email parts show, where a mail can load it; null when they show none. */
  logo?: string | null
}

const section = z.object({ id: z.string(), name: z.string(), use: z.string(), html: z.string() })
const rule = z.object({ text: z.string() })
export const brandEmailAnswer = z.object({
  name: z.string(),
  email: z.object({ cardRadius: z.number().optional() }).passthrough(),
  sections: z.array(section),
  emails: z.array(z.object({ sections: z.array(z.object({ part: z.string(), name: z.string(), html: z.string() })) })),
  rules: z.object({ always: z.array(rule), never: z.array(rule) }),
  voice: z.string().nullable(),
  colors: z.array(z.object({ value: z.string(), only: z.array(z.string()).optional() })),
  /** Which of its files its parts show (`asset:<name>`) and as what. */
  pictures: z.array(z.object({ use: z.string(), kind: z.string() })).optional(),
})
export type BrandEmailAnswer = z.infer<typeof brandEmailAnswer>

const ASSET = /asset:([a-z][a-z0-9-]*)/g
/** The pictures of the design system its email parts show (`asset:<name>`). */
export const picturesIn = (answer: BrandEmailAnswer): string[] => [
  ...new Set([...answer.sections, ...answer.emails.flatMap((e) => e.sections)].flatMap((s) => [...s.html.matchAll(ASSET)].map((m) => m[1]!))),
]

/** The design system in the studio's terms; `pictures` names where each picture is for a mail client. */
export function brandEmailOf(answer: BrandEmailAnswer, pictures: ReadonlyMap<string, string>): BrandEmail {
  const withPictures = (html: string) =>
    html.replace(ASSET, (_all, name: string) => {
      const path = pictures.get(name)
      if (!path) throw new Error(`The design system's picture “${name}” is not in the email asset library`)
      return path
    })
  // Marked as the brand's, so a part never takes the place of a studio section of the same name.
  const key = (id: string) => `brand-${id}`
  const logo = (answer.pictures ?? []).filter((p) => p.kind === 'logo').map((p) => pictures.get(p.use.replace(/^asset:/, ''))).find((p) => p !== undefined)
  const uses = new Map(answer.sections.map((s) => [s.id, s.use]))
  return {
    name: answer.name,
    sections: answer.sections.map((s) => ({ key: key(s.id), name: s.name, role: 'section', description: s.use, html: withPictures(s.html) })),
    start: (answer.emails[0]?.sections ?? []).map((s) => ({ key: key(s.part), name: s.name, role: 'section', description: uses.get(s.part) ?? '', html: withPictures(s.html) })),
    cardRadius: answer.email.cardRadius ?? null,
    rules: { always: answer.rules.always.map((r) => r.text), never: answer.rules.never.map((r) => r.text) },
    voice: answer.voice,
    reservedColors: answer.colors.filter((c) => c.only && c.only.length > 0).map((c) => c.value),
    logo: logo ?? null,
  }
}

/** The font files of the design system (brand.design_asset_list): family, the weights each file holds, its style. */
const fontList = z.object({
  assets: z.array(z.object({ id: z.string(), kind: z.string(), name: z.string(), weight: z.string().nullable(), style: z.enum(['normal', 'italic']).nullable() })),
})
const fontAnswer = z.object({ font: z.object({ mime: z.string(), dataB64: z.string() }) })

export type BrandFontDeps = {
  run: (tool: 'brand.design_asset_list' | 'brand.design_asset_get', input: unknown) => Promise<unknown>
  /** The path of a file already kept under this name in the email asset library. */
  kept: (name: string) => Promise<string | null>
  /** Puts a font file into the email asset library, where mail apps can load it without signing in; its path. */
  keep: (file: { name: string; mime: string; bytes: Uint8Array }) => Promise<string>
}

/** The files of these families that the design system holds, as faces a mail can name. A file goes into the library once: a changed one has a new id. */
export async function readBrandFonts(families: string[], deps: BrandFontDeps): Promise<EmailFontFamily[]> {
  const wanted = new Map(families.map((f) => [f.toLowerCase(), f]))
  const { assets } = fontList.parse(await deps.run('brand.design_asset_list', {}))
  const out = new Map<string, EmailFontFamily>()
  for (const a of assets) {
    const family = a.kind === 'font' ? wanted.get(a.name.toLowerCase()) : undefined
    if (!family) continue
    const name = `Brand font: ${a.name} ${a.weight ?? '400'} (${a.id.slice(0, 8)})`
    let url = await deps.kept(name)
    if (!url) {
      const { font } = fontAnswer.parse(await deps.run('brand.design_asset_get', { name: a.id }))
      url = await deps.keep({ name, mime: font.mime, bytes: new Uint8Array(Buffer.from(font.dataB64, 'base64')) })
    }
    const face = { weight: a.weight ?? '400', style: a.style ?? ('normal' as const), unicodeRange: null, url, format: 'woff2' }
    out.set(family, { family, faces: [...(out.get(family)?.faces ?? []), face] })
  }
  return [...out.values()]
}

const pictureAnswer = z.object({ image: z.object({ mime: z.string(), dataB64: z.string() }) })

export type BrandEmailDeps = {
  /** Runs a brand tool as the email module. */
  run: (tool: 'brand.design_get' | 'brand.design_asset_get', input: unknown) => Promise<unknown>
  /** Whether the style in use has a design system of its own. */
  available: () => Promise<boolean>
  /** Puts a picture into the email asset library (the same bytes once); its path in an email. */
  keep: (file: { name: string; mime: string; bytes: Uint8Array }) => Promise<string>
}

export async function readBrandEmail(deps: BrandEmailDeps): Promise<BrandEmail | null> {
  if (!(await deps.available())) return null
  const answer = brandEmailAnswer.parse(await deps.run('brand.design_get', { for: 'email' }))
  const pictures = new Map<string, string>()
  for (const name of picturesIn(answer)) {
    const { image } = pictureAnswer.parse(await deps.run('brand.design_asset_get', { name }))
    pictures.set(name, await deps.keep({ name, mime: image.mime, bytes: new Uint8Array(Buffer.from(image.dataB64, 'base64')) }))
  }
  return brandEmailOf(answer, pictures)
}
