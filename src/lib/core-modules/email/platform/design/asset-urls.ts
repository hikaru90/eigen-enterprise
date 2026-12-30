/**
 * Where a mail asset lives on the web (Owlery's design-asset-urls, for eigenEnterprise's
 * /api/mail/assets route). Stored emails keep the root-relative path, so they survive the
 * company moving to another address; every render for a mail client or a download makes it
 * absolute under the company's current ORIGIN — and moves an absolute asset URL from any other
 * host (an old address, a test box) onto it. URL structure only: no meaning is read from text.
 * Client-safe. The brand's font files (/fonts/brand/…, the box's own copies) travel the same way.
 */

export const MAIL_ASSET_PREFIX = '/api/mail/assets/'

/** An asset id: 32 random bytes, base64url (43 characters). */
export const MAIL_ASSET_ID = /^[A-Za-z0-9_-]{43}$/

/** The root-relative path of an asset (what emails store). */
export function mailAssetPath(id: string): string {
  return `${MAIL_ASSET_PREFIX}${id}`
}

/** The absolute URL of an asset under `origin` (no trailing slash needed). */
export function mailAssetUrl(id: string, origin: string): string {
  return `${origin.replace(/\/$/, '')}${mailAssetPath(id)}`
}

const ABSOLUTE = /https?:\/\/[^/"'\s)]+\/(api\/mail\/assets\/[A-Za-z0-9_-]+|fonts\/brand\/[a-z0-9-]+\/[0-9a-f]+\.woff2)/gi
const ROOT_RELATIVE = /(^|[\s"'(=])\/(api\/mail\/assets\/[A-Za-z0-9_-]+|fonts\/brand\/[a-z0-9-]+\/[0-9a-f]+\.woff2)/g

/** A bare asset id (an image slot set to just the id) becomes its path; anything else stays (Owlery's normalizeDesignAssetSrc). */
export function normalizeMailAssetSrc(value: string): string {
  const v = value.trim()
  return MAIL_ASSET_ID.test(v) ? mailAssetPath(v) : value
}

/** True when the text links to a mail asset or a brand font (relative or absolute). */
export function hasMailAssetUrls(text: string): boolean {
  return text.includes('/api/mail/assets/') || text.includes('/fonts/brand/')
}

/** Strips any host from asset URLs, so a stored email names its assets by path only. */
export function relativizeMailAssetUrls(text: string): string {
  if (!text) return text
  return text.replace(ABSOLUTE, '/$1')
}

/** Rewrites root-relative and any-host absolute asset URLs onto `origin` (mail clients have no page origin). */
export function absolutizeMailAssetUrls(text: string, origin: string): string {
  const base = origin.replace(/\/$/, '')
  if (!base || !text) return text
  return relativizeMailAssetUrls(text).replace(ROOT_RELATIVE, (_m, lead: string, path: string) => `${lead}${base}/${path}`)
}

/** The asset ids a text links to (to say which emails use an asset before it is deleted). */
export function mailAssetIdsIn(text: string): string[] {
  const out = new Set<string>()
  for (const m of text.matchAll(/\/api\/mail\/assets\/([A-Za-z0-9_-]{43})/g)) out.add(m[1]!)
  return [...out]
}
