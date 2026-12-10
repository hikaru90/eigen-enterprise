import { randomBytes, randomUUID } from 'node:crypto'
import type { DriveSideFileStore } from '$lib/ports/drive'
import { MAIL_ASSET_KINDS, type MailAssetKind, type MailDesignProposal } from '$lib/server/db/email-design.schema'
import type { EmailStore, TemplateRow } from '../store'
import {
  checkEmailTokens,
  EMAIL_TOKEN_NAMES,
  withEmailDesign,
  type EmailBrand,
} from '../templates/brand'
import { readOwlDoc } from '../templates/owl/doc-schema'
import { slotsFromFragment } from '../templates/owl/slots'
import { keyOwlSectionRoot, reapplySavedSection, savedSectionProblem } from '../templates/owl/section-library'
import { serializeOwlDoc } from '../templates/owl/studio'
import { mailAssetIdsIn, mailAssetPath, mailAssetUrl, relativizeMailAssetUrls } from './asset-urls'
import type { MailAssetRow, MailDesignStore, MailSectionRow } from './store'

/**
 * Marketing mail's design (Owlery's design system, inside eigenEnterprise): the asset library
 * (public images, logos and fonts emails link to), the sections saved from the builder (reused in
 * the builder's library, by the AI, and reapplied to the emails that took them), and the email
 * design values on top of the Brand with their notes and the last website proposal.
 */

export class MailDesignError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MailDesignError'
  }
}

/** The largest file an email may link to: mail clients download every image on open. */
export const MAX_MAIL_ASSET_BYTES = 5 * 1024 * 1024

/** What each kind accepts (sniffed from the bytes, never the declared type). SVG is refused: most mail clients don't show it, and served from the app's origin it could carry script. */
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const
const FONT_TYPES = ['font/woff2', 'font/woff', 'font/ttf', 'font/otf'] as const

/** The file type the bytes are, by their signature; null when it is none mail can use. Structure only. */
export function sniffMailAssetType(bytes: Uint8Array): string | null {
  const b = bytes
  const at = (i: number, ...sig: number[]) => sig.every((v, j) => b[i + j] === v)
  const ascii = (i: number, s: string) => at(i, ...[...s].map((c) => c.charCodeAt(0)))
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png'
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg'
  if (ascii(0, 'GIF87a') || ascii(0, 'GIF89a')) return 'image/gif'
  if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) return 'image/webp'
  if (ascii(0, 'wOF2')) return 'font/woff2'
  if (ascii(0, 'wOFF')) return 'font/woff'
  if (at(0, 0x00, 0x01, 0x00, 0x00) || ascii(0, 'true')) return 'font/ttf'
  if (ascii(0, 'OTTO')) return 'font/otf'
  return null
}

const EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'font/woff2': 'woff2',
  'font/woff': 'woff',
  'font/ttf': 'ttf',
  'font/otf': 'otf',
}

function safeFilename(name: string, mime: string): string {
  const base = name.trim().split(/[\\/]/).pop()!.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 120)
  const ext = EXT[mime]!
  if (!base) return `file.${ext}`
  return base.toLowerCase().endsWith(`.${ext}`) || (ext === 'jpg' && /\.jpe?g$/i.test(base)) ? base : `${base}.${ext}`
}

/** A fresh asset id: 32 random bytes, base64url (unguessable; the public URL's only secret). */
export function newMailAssetId(): string {
  return randomBytes(32).toString('base64url')
}

export type MailAssetView = {
  id: string
  kind: MailAssetKind
  name: string
  filename: string
  mime: string
  size: number
  /** What an email stores (root-relative; made absolute for every mail client). */
  path: string
  /** The public address under the company's current origin. */
  url: string
  createdAt: string
}

export type MailSectionView = {
  id: string
  name: string
  description: string | null
  html: string
  slots: Array<{ name: string; type: string; label?: string }>
  /** The emails that took this section (by name). */
  usedBy: Array<{ id: string; name: string }>
  updatedAt: string
}

export type MailDesignView = {
  /** Where the Brand's values come from (an active visual set or the app's own style). */
  brandSource: EmailBrand['source']
  /** The Brand's values for email (before the email design). */
  brandTokens: Record<string, string>
  /** What Marketing mail › Design sets on top (token → value). */
  emailTokens: Record<string, string>
  /** What emails render with. */
  tokens: Record<string, string>
  notes: string
  proposal: MailDesignProposal | null
  updatedAt: string | null
}

export type MailDesignDeps = {
  store: MailDesignStore
  /** The email platform's store: owl templates are read (usage) and written (reapply) there. */
  emailStore: Pick<EmailStore, 'listTemplates' | 'updateTemplate'>
  /** Drive storage's mail-assets area (drive.side-files liveStore). */
  blobs: () => Promise<DriveSideFileStore>
  /** The Brand as email tokens, before Marketing mail's design values. */
  baseBrand: () => Promise<EmailBrand>
  /** This server's public origin (ORIGIN). */
  origin: () => string
}

function assetView(a: MailAssetRow, origin: string): MailAssetView {
  return {
    id: a.id,
    kind: a.kind,
    name: a.name,
    filename: a.filename,
    mime: a.mime,
    size: a.size,
    path: mailAssetPath(a.id),
    url: mailAssetUrl(a.id, origin),
    createdAt: a.createdAt.toISOString(),
  }
}

function owlTemplates(rows: TemplateRow[]) {
  return rows.flatMap((t) => {
    if (t.format !== 'owl') return []
    const read = readOwlDoc(t.body)
    return read.ok ? [{ row: t, doc: read.doc }] : []
  })
}

export class MailDesignService {
  constructor(private readonly deps: MailDesignDeps) {}

  // ─── assets ────────────────────────────────────────────────────────────────

  async listAssets(): Promise<MailAssetView[]> {
    const origin = this.deps.origin()
    return (await this.deps.store.listAssets()).map((a) => assetView(a, origin))
  }

  async getAsset(id: string): Promise<MailAssetView> {
    const a = await this.deps.store.getAsset(id)
    if (!a) throw new MailDesignError('That file is not in the email asset library (any more).')
    return assetView(a, this.deps.origin())
  }

  /** Checks the bytes for `kind`: size, a type mail can use. Returns the sniffed type. */
  private checkFile(kind: string, bytes: Uint8Array): string {
    if (!(MAIL_ASSET_KINDS as readonly string[]).includes(kind)) throw new MailDesignError(`The kind is one of ${MAIL_ASSET_KINDS.join(', ')}.`)
    if (bytes.byteLength === 0) throw new MailDesignError('The file is empty.')
    if (bytes.byteLength > MAX_MAIL_ASSET_BYTES) throw new MailDesignError(`The file is ${(bytes.byteLength / 1024 / 1024).toFixed(1)} MB; an email asset may be at most 5 MB (mail clients download every image when the mail opens).`)
    const mime = sniffMailAssetType(bytes)
    const allowed: readonly string[] = kind === 'font' ? FONT_TYPES : IMAGE_TYPES
    if (!mime || !allowed.includes(mime)) {
      throw new MailDesignError(
        kind === 'font'
          ? 'A font is a WOFF2, WOFF, TTF or OTF file.'
          : 'An image is a PNG, JPEG, GIF or WebP file (SVG does not show in most mail clients).',
      )
    }
    return mime
  }

  /** Adds a file (the same bytes again give the asset that already has them). */
  async uploadAsset(input: { kind: string; name?: string; filename: string; bytes: Uint8Array }, by: string): Promise<MailAssetView & { created: boolean }> {
    const mime = this.checkFile(input.kind, input.bytes)
    const blobs = await this.deps.blobs()
    const { sha256, size } = await blobs.put(input.bytes)
    const existing = await this.deps.store.assetBySha(sha256)
    if (existing) return { ...assetView(existing, this.deps.origin()), created: false }
    const filename = safeFilename(input.filename, mime)
    const row = await this.deps.store.insertAsset({
      id: newMailAssetId(),
      sha256,
      kind: input.kind as MailAssetKind,
      name: (input.name?.trim() || input.filename.trim() || filename).slice(0, 200),
      filename,
      mime,
      size,
      createdBy: by,
    })
    return { ...assetView(row, this.deps.origin()), created: true }
  }

  /** Renames an asset and/or replaces its file (its address stays: emails that link to it show the new file). */
  async updateAsset(id: string, patch: { name?: string; file?: { filename: string; bytes: Uint8Array } }): Promise<MailAssetView> {
    const a = await this.deps.store.getAsset(id)
    if (!a) throw new MailDesignError('That file is not in the email asset library (any more).')
    const set: Partial<MailAssetRow> = {}
    if (patch.name !== undefined) {
      if (!patch.name.trim()) throw new MailDesignError('Give the file a name.')
      set.name = patch.name.trim().slice(0, 200)
    }
    let oldSha: string | null = null
    if (patch.file) {
      const mime = this.checkFile(a.kind, patch.file.bytes)
      const blobs = await this.deps.blobs()
      const { sha256, size } = await blobs.put(patch.file.bytes)
      if (sha256 !== a.sha256) {
        const twin = await this.deps.store.assetBySha(sha256)
        if (twin) throw new MailDesignError(`That file is already in the library as “${twin.name}”.`)
        oldSha = a.sha256
        Object.assign(set, { sha256, size, mime, filename: safeFilename(patch.file.filename, mime) })
      }
    }
    if (Object.keys(set).length === 0) return assetView(a, this.deps.origin())
    const row = await this.deps.store.updateAsset(id, set)
    if (oldSha) await (await this.deps.blobs()).remove(oldSha)
    return assetView(row, this.deps.origin())
  }

  /** The emails and saved sections that link to an asset. */
  async assetUsers(id: string): Promise<{ emails: Array<{ id: string; name: string }>; sections: Array<{ id: string; name: string }> }> {
    const emails = (await this.deps.emailStore.listTemplates()).filter((t) => mailAssetIdsIn(t.body).includes(id)).map((t) => ({ id: t.id, name: t.name }))
    const sections = (await this.deps.store.listSections()).filter((s) => mailAssetIdsIn(s.html).includes(id)).map((s) => ({ id: s.id, name: s.name }))
    return { emails, sections }
  }

  /**
   * Deletes an asset and its bytes. Refused while emails or saved sections link to it (a deleted
   * image breaks every mail that shows it, sent ones too) unless `force`.
   */
  async deleteAsset(id: string, force = false): Promise<{ id: string; usedBy: string[] }> {
    const a = await this.deps.store.getAsset(id)
    if (!a) throw new MailDesignError('That file is not in the email asset library (any more).')
    const users = await this.assetUsers(id)
    const names = [...users.emails.map((e) => e.name), ...users.sections.map((s) => s.name)]
    if (names.length > 0 && !force) {
      throw new MailDesignError(`“${a.name}” is used by ${names.join(', ')}. Delete it anyway only if those emails may show a broken image (force).`)
    }
    await this.deps.store.deleteAsset(id)
    await (await this.deps.blobs()).remove(a.sha256)
    return { id, usedBy: names }
  }

  /** An asset's bytes for the public route; null when there is no such asset. */
  async readAsset(id: string): Promise<{ row: MailAssetRow; bytes: Uint8Array } | null> {
    const row = await this.deps.store.getAsset(id)
    if (!row) return null
    return { row, bytes: await (await this.deps.blobs()).get(row.sha256) }
  }

  // ─── saved sections ────────────────────────────────────────────────────────

  private async sectionView(s: MailSectionRow, templates?: TemplateRow[]): Promise<MailSectionView> {
    const rows = templates ?? (await this.deps.emailStore.listTemplates())
    return {
      id: s.id,
      name: s.name,
      description: s.description,
      html: s.html,
      slots: slotsFromFragment(s.html).map((slot) => ({ name: slot.name, type: slot.type, ...(slot.label ? { label: slot.label } : {}) })),
      usedBy: owlTemplates(rows)
        .filter((t) => t.doc.sections.some((sec) => sec.key === s.id))
        .map((t) => ({ id: t.row.id, name: t.row.name })),
      updatedAt: s.updatedAt.toISOString(),
    }
  }

  async listSections(): Promise<MailSectionView[]> {
    const [sections, templates] = await Promise.all([this.deps.store.listSections(), this.deps.emailStore.listTemplates()])
    return Promise.all(sections.map((s) => this.sectionView(s, templates)))
  }

  async getSection(id: string): Promise<MailSectionView> {
    const s = await this.deps.store.getSection(id)
    if (!s) throw new MailDesignError('That saved section does not exist (any more).')
    return this.sectionView(s)
  }

  /**
   * Saves section HTML from the builder as a reusable section (Owlery's saveOwlComponent), or
   * updates a saved one (its id given): name, description, and the HTML keyed to the section.
   */
  async saveSection(input: { id?: string; name: string; description?: string | null; html?: string }, by: string): Promise<MailSectionView> {
    const name = input.name.trim()
    if (!name) throw new MailDesignError('Give the section a name.')
    const description = input.description?.trim() || null
    if (input.id) {
      const existing = await this.deps.store.getSection(input.id)
      if (!existing) throw new MailDesignError('That saved section does not exist (any more).')
      let html = existing.html
      if (input.html !== undefined) {
        const problem = savedSectionProblem(input.html)
        if (problem) throw new MailDesignError(problem)
        html = keyOwlSectionRoot(relativizeMailAssetUrls(input.html), existing.id)
      }
      return this.sectionView(await this.deps.store.updateSection(existing.id, { name: name.slice(0, 120), description, html }))
    }
    if (input.html === undefined) throw new MailDesignError('A new section needs its HTML.')
    const problem = savedSectionProblem(input.html)
    if (problem) throw new MailDesignError(problem)
    const id = randomUUID()
    const html = keyOwlSectionRoot(relativizeMailAssetUrls(input.html), id)
    return this.sectionView(await this.deps.store.insertSection({ id, name: name.slice(0, 120), description, html, createdBy: by }))
  }

  /** Deletes a saved section; emails that took it keep their copy (it only leaves the library). */
  async deleteSection(id: string): Promise<{ id: string; keptIn: string[] }> {
    const view = await this.getSection(id)
    await this.deps.store.deleteSection(id)
    return { id, keptIn: view.usedBy.map((u) => u.name) }
  }

  /**
   * Puts the saved section's current HTML into every email that took it (or only `templateIds`),
   * each slot keeping its value by name. Saves those emails; returns which changed.
   */
  async reapplySection(id: string, templateIds?: string[]): Promise<{ updated: Array<{ id: string; name: string; sections: number }> }> {
    const s = await this.deps.store.getSection(id)
    if (!s) throw new MailDesignError('That saved section does not exist (any more).')
    const only = templateIds ? new Set(templateIds) : null
    const updated: Array<{ id: string; name: string; sections: number }> = []
    for (const t of owlTemplates(await this.deps.emailStore.listTemplates())) {
      if (only && !only.has(t.row.id)) continue
      const out = reapplySavedSection(t.doc, s.id, s.html)
      if (out.replaced === 0) continue
      await this.deps.emailStore.updateTemplate(t.row.id, { body: serializeOwlDoc(out.doc) })
      updated.push({ id: t.row.id, name: t.row.name, sections: out.replaced })
    }
    return { updated }
  }

  // ─── design values ─────────────────────────────────────────────────────────

  async design(): Promise<MailDesignView> {
    const [base, row] = await Promise.all([this.deps.baseBrand(), this.deps.store.getDesign()])
    const emailTokens = row?.tokens ?? {}
    return {
      brandSource: base.source,
      brandTokens: base.tokens,
      emailTokens,
      tokens: withEmailDesign(base, emailTokens).tokens,
      notes: row?.notes ?? '',
      proposal: row?.proposal ?? null,
      updatedAt: row ? row.updatedAt.toISOString() : null,
    }
  }

  /** The Brand with the email design values on top (what every email renders with). */
  async brand(): Promise<EmailBrand> {
    const [base, row] = await Promise.all([this.deps.baseBrand(), this.deps.store.getDesign()])
    return withEmailDesign(base, row?.tokens ?? {})
  }

  /**
   * Sets design notes and/or email values: `tokens` maps a token to its value, or to null to
   * follow the Brand again. Only the tokens named change.
   */
  async updateDesign(patch: { notes?: string; tokens?: Record<string, string | null> }, by: string): Promise<MailDesignView> {
    const row = await this.deps.store.getDesign()
    let tokens: Record<string, string> | undefined
    if (patch.tokens) {
      const next: Record<string, string> = { ...(row?.tokens ?? {}) }
      for (const [k, v] of Object.entries(patch.tokens)) {
        if (!(EMAIL_TOKEN_NAMES as readonly string[]).includes(k)) throw new MailDesignError(`“${k}” is not an email design token (${EMAIL_TOKEN_NAMES.join(', ')}).`)
        if (v === null) delete next[k]
        else next[k] = v
      }
      try {
        tokens = checkEmailTokens(next)
      } catch (err) {
        throw new MailDesignError(err instanceof Error ? err.message : String(err))
      }
    }
    if (patch.notes !== undefined && patch.notes.length > 20_000) throw new MailDesignError('The design notes may be at most 20,000 characters.')
    await this.deps.store.putDesign({ ...(patch.notes !== undefined ? { notes: patch.notes } : {}), ...(tokens ? { tokens } : {}), updatedBy: by })
    return this.design()
  }

  /** Keeps a website proposal for the admin (replacing an earlier one). */
  async propose(proposal: MailDesignProposal, by: string): Promise<MailDesignView> {
    try {
      checkEmailTokens(proposal.tokens)
    } catch (err) {
      throw new MailDesignError(err instanceof Error ? err.message : String(err))
    }
    await this.deps.store.putDesign({ proposal, updatedBy: by })
    return this.design()
  }

  /**
   * Accepts what the admin picked from the proposal: the named tokens become email values, and
   * the notes replace the design notes when `notes`. The proposal is then closed.
   */
  async acceptProposal(pick: { tokens: string[]; notes: boolean }, by: string): Promise<MailDesignView> {
    const row = await this.deps.store.getDesign()
    const proposal = row?.proposal
    if (!proposal) throw new MailDesignError('There is no website proposal to accept. Propose from a website first.')
    const unknown = pick.tokens.filter((t) => !(t in proposal.tokens))
    if (unknown.length > 0) throw new MailDesignError(`The proposal has no value for ${unknown.join(', ')}.`)
    const tokens = { ...(row?.tokens ?? {}) }
    for (const t of pick.tokens) tokens[t] = proposal.tokens[t]!
    await this.deps.store.putDesign({
      tokens: checkEmailTokens(tokens),
      ...(pick.notes ? { notes: proposal.notes } : {}),
      proposal: null,
      updatedBy: by,
    })
    return this.design()
  }

  /** Closes the proposal without taking anything from it (downloaded files stay in the library). */
  async dismissProposal(by: string): Promise<MailDesignView> {
    await this.deps.store.putDesign({ proposal: null, updatedBy: by })
    return this.design()
  }
}
