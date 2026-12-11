import type { PageServerLoad } from 'eigen-sdk/official/ui/types'
import { safeReturnTo } from '../../../../client/return-to'
import {
  driveService,
  drivePage,
  isRevisioned,
  LOCK_HEARTBEAT_MS,
  parseCsv,
  previewKind,
  renderDriveMarkdown,
  requestActor,
  TEXT_PREVIEW_MAX_BYTES,
} from '../../../../seam'
import { blobsOf } from 'eigen-sdk/official'
import { driveContext } from '../../../../context'

/** CSV previews show at most this many rows (the full file downloads). */
const CSV_PREVIEW_ROWS = 500
/** Text previews show at most this many characters. */
const TEXT_PREVIEW_CHARS = 200_000
const TEXT_PREVIEW_TOO_LARGE = 'This file is too large to preview, download it instead.'

/**
 * Open a file (/drive/file/[id]). People who may edit a Markdown/CSV file
 * get the in-place editor (D2: `content` is its text); everyone else the
 * preview: Markdown rendered and sanitized server side, CSV parsed into a
 * table, HTML as the page itself (a sandboxed frame from /api/drive/view,
 * its source text alongside; a page people fill in saves as a new version,
 * components/html-file.svelte), images and PDF from the content endpoint,
 * else a download.
 * Revisions are listed with their authors (Markdown/CSV and office files
 * keep one per save; any file has them once an upload replaced it).
 */
export const load = (async (event) => {
  const actor = requestActor(event)
  const drive = await driveService()
  const returnTo = safeReturnTo(event.url.searchParams.get('from'))
  return drivePage(async () => {
    const info = await drive.fileInfo(actor, event.params.id)
    const kind = previewKind(info.file.name, info.file.mime ?? '')
    let html: string | null = null
    let text: string | null = null
    let textError: string | null = null
    let table: { rows: string[][]; truncated: boolean } | null = null
    let content: string | null = null
    let viewUrl: string | null = null
    /** The content an HTML page's save starts from (null: not HTML, or too large to edit in place). */
    let htmlSha256: string | null = null
    if (kind === 'html' && actor.kind === 'user') {
      viewUrl = blobsOf(driveContext()).viewTokens.url({ userId: actor.userId, folderId: info.file.parentId ?? null, fileId: info.file.id, fileName: info.file.name })
    }
    const previewsText = kind === 'markdown' || kind === 'csv' || kind === 'html' || kind === 'text'
    if (previewsText && info.file.size === undefined) throw new Error(`drive file ${info.file.id} has no size, so its text preview can't be capped`)
    if (previewsText && info.file.size! > TEXT_PREVIEW_MAX_BYTES) {
      textError = TEXT_PREVIEW_TOO_LARGE
    } else if (previewsText) {
      if (kind === 'html') {
        const read = await drive.readFile(actor, event.params.id)
        content = new TextDecoder().decode(read.bytes)
        htmlSha256 = read.file.sha256
      } else content = (await drive.readText(actor, event.params.id)).content
      if (kind === 'markdown') html = renderDriveMarkdown(content)
      else if (kind === 'csv') {
        const rows = parseCsv(content)
        table = { rows: rows.slice(0, CSV_PREVIEW_ROWS), truncated: rows.length > CSV_PREVIEW_ROWS }
      } else text = content.slice(0, TEXT_PREVIEW_CHARS)
    }
    // Any file can have revisions: documents keep one per save, and an upload that replaced a file left its old version.
    const revisions = await drive.listRevisions(actor, event.params.id)
    // The editor lists the revisions its saves add, so a document always gets its authors.
    const people = isRevisioned(info.file.name) || revisions.length > 0 ? (await drive.shareTargets()).people : []
    const authors = Object.fromEntries(people.map((p) => [p.id, p.name || p.email]))
    // Too large to load is too large to edit in place.
    const editable =
      info.canEdit && textError === null && isRevisioned(info.file.name) && (kind === 'markdown' || kind === 'csv')
    // The side panel's owner and sharing state (same rules as the listings).
    const described = (await drive.describeItems(actor, [info.file]))[`file:${info.file.id}`]!
    return {
      ...info,
      kind,
      html,
      text,
      textError,
      table,
      viewUrl,
      htmlSha256,
      revisions,
      authors,
      editable,
      content: editable ? content : null,
      heartbeatMs: LOCK_HEARTBEAT_MS,
      /** Who is looking: the author of comments and tracked changes an office viewer writes. */
      viewer: event.locals.user ? { id: event.locals.user.id, name: event.locals.user.name || event.locals.user.email } : null,
      described,
      returnTo,
    }
  })
}) satisfies PageServerLoad
