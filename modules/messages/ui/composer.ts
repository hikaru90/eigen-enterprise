/**
 * The composer's formatting buttons (bold, italic, code, link) insert
 * Markdown around the selection — messages are Markdown, so what you see in
 * the box is what gets rendered. Pure so it is unit-tested.
 */

export type Format = 'bold' | 'italic' | 'strike' | 'code' | 'link'

export type Edit = { text: string; selectionStart: number; selectionEnd: number }

// The wire type of /api/messages/drive-folders (served by Drive) is core: $lib/messages/composer.
export type { DriveFileOption, DriveFolderOption } from '$lib/messages/composer'
import type { DriveFolderOption } from '$lib/messages/composer'

const MARKS: Record<Exclude<Format, 'link'>, string> = { bold: '**', italic: '_', strike: '~~', code: '`' }

/** Wraps the selection (or inserts an empty pair with the caret inside). */
export function applyFormat(text: string, start: number, end: number, format: Format): Edit {
  const a = Math.max(0, Math.min(start, end, text.length))
  const b = Math.min(text.length, Math.max(start, end))
  const selected = text.slice(a, b)
  if (format === 'link') {
    const label = selected || 'link'
    const inserted = `[${label}](https://)`
    // Select the URL placeholder so typing replaces it.
    const urlStart = a + label.length + 3
    return { text: text.slice(0, a) + inserted + text.slice(b), selectionStart: urlStart, selectionEnd: urlStart + 'https://'.length }
  }
  const mark = format === 'code' && selected.includes('\n') ? '```' : MARKS[format]
  const open = mark === '```' ? '```\n' : mark
  const close = mark === '```' ? '\n```' : mark
  return {
    text: text.slice(0, a) + open + selected + close + text.slice(b),
    selectionStart: a + open.length,
    selectionEnd: a + open.length + selected.length,
  }
}

/** Inserts text at the caret (the emoji picker), replacing any selection. */
export function insertAt(text: string, start: number, end: number, insert: string): Edit {
  const a = Math.max(0, Math.min(start, end, text.length))
  const b = Math.min(text.length, Math.max(start, end))
  const caret = a + insert.length
  return { text: text.slice(0, a) + insert + text.slice(b), selectionStart: caret, selectionEnd: caret }
}

/** Formats a Drive folder link as Markdown (`[FolderName](/drive/folder/<id>)`). */
export function formatDriveFolderLink(
  folder: Pick<DriveFolderOption, 'id' | 'name' | 'href'>,
): string {
  const label = folder.name
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\[|\]/g, '\\$&')
  const safeLabel = label || 'Drive folder'
  const href = folder.href || `/drive/folder/${folder.id}`
  return `[${safeLabel}](${href})`
}

/** What kind of file a Drive file is, by its media type: picks the card's icon (structure, not meaning). */
export type FileKind = 'pdf' | 'image' | 'sheet' | 'slides' | 'doc' | 'file'

export function fileKind(mime: string): FileKind {
  const m = mime.toLowerCase()
  if (m === 'application/pdf') return 'pdf'
  if (m.startsWith('image/')) return 'image'
  if (m.includes('spreadsheet') || m === 'text/csv' || m.includes('ms-excel')) return 'sheet'
  if (m.includes('presentation') || m.includes('ms-powerpoint')) return 'slides'
  if (m.startsWith('text/') || m.includes('wordprocessing') || m === 'application/msword') return 'doc'
  return 'file'
}

/** messages.file_access, per file: may the reader open it; for the sharer, who of the members may not. */
export type FileLinkAccess = { fileId: string; canOpen: boolean; membersWithoutAccess: Array<{ id: string; name: string }> }
