import { m } from '$lib/paraglide/messages.js'
import type { MailDesignProposal } from '$lib/server/db/email-design.schema'
import { emailDesignToken, type DesignTokenInput } from '../../decision-kinds'
import type { OwlAiDeps, OwlAiRun } from './ai'
import { stripFences } from './ai'
import { EMAIL_FORMATTING_RULES } from './email-formatting-rules'
import type { MailDesignService } from './service'
import {
  extractLogoUrl,
  extractStylesheetUrls,
  inlineCss,
  parseFontFaces,
  siteFacts,
  uniqueFontsByFamily,
  visibleText,
  type ParsedFontFace,
  type SiteFacts,
} from './site-facts'

/**
 * Proposing email design values from a website (Owlery's "infer design system from a URL"),
 * for the admin to accept on Marketing mail › Design. Split by engine (AGENTS.md):
 * - code fetches the page and its stylesheets (public addresses only) and counts the colours,
 *   fonts and radii its CSS uses, and the logo its markup declares (site-facts.ts);
 * - the decision model picks, per email token, which of the site's values plays that role, or
 *   keeps the Brand's (kind email.design_token: a closed set offered per call);
 * - the chat model writes the design notes (voice, layout, buttons, logo use) — only words.
 * The logo and the picked fonts' files go into the asset library. Nothing is applied: the
 * proposal waits until the admin accepts what they want.
 */

/** What each token does in an email (the role the decision model fills). */
export const TOKEN_ROLES: Record<string, { role: string; facts: 'colors' | 'fonts' | 'radii' }> = {
  primary: { role: 'the brand colour of buttons, links and accents', facts: 'colors' },
  primaryForeground: { role: 'the text colour on primary-coloured buttons', facts: 'colors' },
  accent: { role: 'a second brand colour for the one thing that should stand out (a box, a marker); not the button colour', facts: 'colors' },
  accentForeground: { role: 'the text colour on the accent colour', facts: 'colors' },
  background: { role: 'the page backdrop behind the email', facts: 'colors' },
  surface: { role: 'the background of the email’s content area (cards, the main column)', facts: 'colors' },
  foreground: { role: 'the main text colour', facts: 'colors' },
  muted: { role: 'a quiet fill for secondary areas', facts: 'colors' },
  mutedForeground: { role: 'the colour of secondary text (footer, captions)', facts: 'colors' },
  border: { role: 'the colour of dividers and borders', facts: 'colors' },
  font: { role: 'the body text font', facts: 'fonts' },
  headingFont: { role: 'the heading font', facts: 'fonts' },
  radius: { role: 'the corner radius of buttons and cards', facts: 'radii' },
}

export const KEEP = 'keep'

/** The site's facts for one kind, as the decision model reads them. */
export function factsText(facts: SiteFacts, kind: 'colors' | 'fonts' | 'radii'): string {
  if (kind === 'colors') {
    return facts.colors
      .map((c) => `- ${c.hex}: used ${c.count}×${c.properties.length ? ` as ${c.properties.join(', ')}` : ''}${c.selectors.length ? ` on ${c.selectors.join(' | ')}` : ''}${c.variables.length ? `; named ${c.variables.join(', ')}` : ''}`)
      .join('\n')
  }
  if (kind === 'fonts') {
    return facts.fonts.map((f) => `- ${f.family}: used ${f.count}× on ${f.selectors.join(' | ')}${f.hasFontFace ? ' (the site ships this font)' : ''}`).join('\n')
  }
  return facts.radii.map((r) => `- ${r.value}: used ${r.count}× on ${r.selectors.join(' | ')}`).join('\n')
}

/** The closed set offered for one token: the site's values of its kind, plus keeping the Brand's. */
export function candidatesFor(facts: SiteFacts, kind: 'colors' | 'fonts' | 'radii', brandValue: string): Record<string, string> {
  const out: Record<string, string> = {}
  if (kind === 'colors') for (const c of facts.colors) out[`c${c.hex.slice(1)}`] = `${c.hex} (used ${c.count}×)`
  if (kind === 'fonts') facts.fonts.forEach((f, i) => (out[`f${i}`] = `${f.family} (used ${f.count}×)`))
  if (kind === 'radii') for (const r of facts.radii) out[`r${r.value}`] = `${r.value} (used ${r.count}×)`
  out[KEEP] = `Keep the Brand’s current value (${brandValue}): none of the site’s values plays this role.`
  return out
}

/** The token value a picked choice stands for (font picks become an email-safe font stack). */
export function valueOfChoice(facts: SiteFacts, choice: string): string | null {
  if (choice === KEEP) return null
  if (choice.startsWith('c')) return `#${choice.slice(1)}`
  if (choice.startsWith('r')) return choice.slice(1)
  const font = facts.fonts[Number(choice.slice(1))]
  if (!font) return null
  const family = font.family.replace(/[^\p{L}\p{N} _-]/gu, '').trim()
  return family ? `'${family}', 'Helvetica Neue', Arial, sans-serif` : null
}

export type InferDeps = {
  /** GET a public URL (fetchPublicUrl: public addresses only, redirects checked, size-capped). */
  fetchUrl: (url: string, maxBytes: number) => Promise<{ url: string; status: number; contentType: string; body: Buffer; truncated: boolean }>
  ai: Pick<OwlAiDeps, 'write' | 'pick'>
  design: MailDesignService
}

const PAGE_BYTES = 3 * 1024 * 1024
const CSS_BYTES = 1024 * 1024
const ASSET_BYTES = 5 * 1024 * 1024

function filenameOf(url: string, fallback: string): string {
  try {
    return new URL(url).pathname.split('/').filter(Boolean).pop() || fallback
  } catch {
    return fallback
  }
}

export async function inferDesignFromSite(rawUrl: string, run: OwlAiRun, deps: InferDeps): Promise<MailDesignProposal> {
  const emit = run.emit ?? (() => {})
  const check = () => {
    if (run.signal?.aborted) {
      const err = new Error('Stopped')
      err.name = 'AbortError'
      throw err
    }
  }
  const trimmed = rawUrl.trim()
  const start = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  emit({ type: 'step', message: m.email_design_step_opening({ url: start }) })
  const page = await deps.fetchUrl(start, PAGE_BYTES)
  if (page.status >= 400) throw new Error(`${start} answered HTTP ${page.status}.`)
  if (!/html|text\/plain/i.test(page.contentType)) throw new Error(`${start} is not a web page (${page.contentType || 'no content type'}).`)
  const html = page.body.toString('utf8')
  const base = new URL(page.url)

  check()
  const sheets = extractStylesheetUrls(html, base)
  emit({ type: 'step', message: sheets.length === 1 ? m.email_design_step_reading_one() : m.email_design_step_reading_many({ count: sheets.length }) })
  let css = inlineCss(html)
  const faces: ParsedFontFace[] = []
  for (const sheet of sheets) {
    check()
    try {
      const res = await deps.fetchUrl(sheet, CSS_BYTES)
      if (res.status >= 400) {
        emit({ type: 'step', message: m.email_design_step_skipped_http({ sheet, status: res.status }) })
        continue
      }
      const text = res.body.toString('utf8')
      css += `\n${text}`
      faces.push(...parseFontFaces(text, res.url))
    } catch (err) {
      emit({ type: 'step', message: m.email_design_step_skipped({ sheet, error: err instanceof Error ? err.message : String(err) }) })
    }
  }
  const facts = siteFacts(css, uniqueFontsByFamily(faces))
  emit({ type: 'context', content: ['# Colours', factsText(facts, 'colors') || '(none)', '', '# Fonts', factsText(facts, 'fonts') || '(none)', '', '# Corner radii', factsText(facts, 'radii') || '(none)'].join('\n') })

  const current = await deps.design.design()
  const tokens: Record<string, string> = {}
  for (const [token, { role, facts: kind }] of Object.entries(TOKEN_ROLES)) {
    check()
    const has = kind === 'colors' ? facts.colors.length : kind === 'fonts' ? facts.fonts.length : facts.radii.length
    if (has === 0) {
      emit({ type: 'step', message: kind === 'radii' ? m.email_design_step_no_radii({ token }) : kind === 'colors' ? m.email_design_step_no_colors({ token }) : m.email_design_step_no_fonts({ token }) })
      continue
    }
    const input: DesignTokenInput = { url: page.url, token, role, facts: factsText(facts, kind), candidates: candidatesFor(facts, kind, current.tokens[token] ?? '') }
    const choice = await deps.ai.pick(emailDesignToken, input, run.userId)
    const value = valueOfChoice(facts, choice)
    if (value === null) {
      emit({ type: 'step', message: m.email_design_step_keeps({ token, value: current.tokens[token] ?? '' }) })
      continue
    }
    tokens[token] = value
    emit({ type: 'step', message: `${token}: ${value}` })
  }

  // The logo the markup declares, and the picked fonts' files, into the asset library.
  const assetIds: string[] = []
  const logoUrl = extractLogoUrl(html, base)
  if (logoUrl) {
    check()
    try {
      const res = await deps.fetchUrl(logoUrl, ASSET_BYTES)
      if (res.status >= 400 || res.truncated) throw new Error(res.truncated ? 'larger than 5 MB' : `HTTP ${res.status}`)
      const asset = await deps.design.uploadAsset({ kind: 'logo', name: `Logo (${base.hostname})`, filename: filenameOf(res.url, 'logo'), bytes: new Uint8Array(res.body) }, run.userId)
      assetIds.push(asset.id)
      emit({ type: 'step', message: m.email_design_step_logo_saved({ name: asset.name }) })
    } catch (err) {
      emit({ type: 'step', message: m.email_design_step_logo_failed({ url: logoUrl, error: err instanceof Error ? err.message : String(err) }) })
    }
  } else {
    emit({ type: 'step', message: m.email_design_step_no_logo() })
  }
  const pickedFamilies = new Set(['font', 'headingFont'].map((t) => tokens[t]?.match(/^'([^']+)'/)?.[1]?.toLowerCase()).filter(Boolean))
  for (const face of uniqueFontsByFamily(faces).filter((f) => pickedFamilies.has(f.family.replace(/[^\p{L}\p{N} _-]/gu, '').trim().toLowerCase()))) {
    check()
    try {
      const res = await deps.fetchUrl(face.url, ASSET_BYTES)
      if (res.status >= 400 || res.truncated) throw new Error(res.truncated ? 'larger than 5 MB' : `HTTP ${res.status}`)
      const asset = await deps.design.uploadAsset({ kind: 'font', name: face.family, filename: filenameOf(res.url, face.family), bytes: new Uint8Array(res.body) }, run.userId)
      assetIds.push(asset.id)
      emit({ type: 'step', message: m.email_design_step_font_saved({ family: face.family }) })
    } catch (err) {
      emit({ type: 'step', message: m.email_design_step_font_failed({ family: face.family, error: err instanceof Error ? err.message : String(err) }) })
    }
  }

  check()
  const picked = { ...current.tokens, ...tokens }
  const system = [
    'You write the design notes a company’s marketing emails follow, from its website.',
    'Write Markdown with these headings: Voice and tone, Colours, Typography, Buttons and links, Logo, Layout.',
    'Use the email design values listed (they are decided; do not change or invent values). Describe how to use them in email.',
    'Base voice and tone on the website text only. Be concrete and short (at most about 300 words). Return only the Markdown.',
  ].join(' ')
  const user = [
    `# Website: ${page.url}`,
    '',
    '# Email design values',
    Object.entries(picked).map(([k, v]) => `- ${k}: ${v}${k in tokens ? ' (from the site)' : ' (the Brand’s)'}`).join('\n'),
    '',
    '# What the site’s CSS uses',
    factsText(facts, 'colors'),
    factsText(facts, 'fonts'),
    '',
    '# The site’s text (scripts and markup removed)',
    visibleText(html),
    '',
    '# Email formatting rules',
    EMAIL_FORMATTING_RULES.trim(),
  ].join('\n')
  emit({ type: 'system', content: system })
  emit({ type: 'step', message: m.email_design_step_notes() })
  const notes = stripFences(
    await deps.ai.write({
      userId: run.userId,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      task: 'email.design_notes',
      signal: run.signal,
      onDelta: (delta) => emit({ type: 'text', delta }),
    }),
  )
  if (!notes.trim()) throw new Error('The AI wrote no design notes.')

  const proposal: MailDesignProposal = { sourceUrl: page.url, tokens, notes: notes.slice(0, 20_000), assetIds, at: new Date().toISOString() }
  await deps.design.propose(proposal, run.userId)
  emit({ type: 'step', message: m.email_design_step_ready() })
  return proposal
}
