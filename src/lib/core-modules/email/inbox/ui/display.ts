import type { MailPerson } from '../store'
import type { Folder, LabelColor, MoveTarget } from '../types'
import { m } from '$lib/paraglide/messages.js'

/** Small view helpers for the Inbox page (client-safe). */

/** Where the opened mail can go from the folder it is in, in button order. */
export function moveActions(folder: Folder): Array<{ folder: MoveTarget; label: string }> {
  switch (folder) {
    case 'inbox':
      return [
        { folder: 'archive', label: m.drive_bulk_archive() },
        { folder: 'spam', label: m.email_inbox_move_spam() },
        { folder: 'trash', label: m.email_inbox_move_trash() },
      ]
    case 'archive':
      return [
        { folder: 'inbox', label: m.email_inbox_move_back_to_inbox() },
        { folder: 'spam', label: m.email_inbox_move_spam() },
        { folder: 'trash', label: m.email_inbox_move_trash() },
      ]
    case 'spam':
      return [
        { folder: 'inbox', label: m.email_inbox_move_not_spam() },
        { folder: 'trash', label: m.email_inbox_move_trash() },
      ]
    case 'trash':
      return [{ folder: 'inbox', label: m.email_inbox_move_back_to_inbox() }]
    case 'sent':
      return [{ folder: 'trash', label: m.email_inbox_move_trash() }]
  }
}

export function personLabel(p: MailPerson): string {
  return p.name ?? p.address
}

export function personFull(p: MailPerson): string {
  return p.name ? `${p.name} <${p.address}>` : p.address
}

/** The list's time column: the time today, the day this year, the date before. */
export function shortWhen(iso: string, now: Date, locale?: string): string {
  const d = new Date(iso)
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString(locale, { day: 'numeric', month: 'short' })
  return d.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })
}

export function fullWhen(iso: string, locale?: string): string {
  return new Date(iso).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** Label colours: the board's muted grounds plus its one coral accent (fixed in light and dark mode). */
const LABEL_DOTS: Record<LabelColor, string> = {
  slate: '#3f4f66',
  stone: '#767676',
  sage: '#6f8a6a',
  sky: '#6e8fb0',
  sand: '#b39a6b',
  coral: 'var(--tone-coral)',
}

export const LABEL_COLOR_NAMES: Record<LabelColor, () => string> = {
  slate: m.email_inbox_color_slate,
  stone: m.email_inbox_color_stone,
  sage: m.email_inbox_color_sage,
  sky: m.email_inbox_color_sky,
  sand: m.email_inbox_color_sand,
  coral: m.email_inbox_color_coral,
}

/** Folder names in the reader's language (the server's FolderView.label stays English). */
export const FOLDER_NAMES: Record<Folder, typeof m.email_inbox_folder_inbox> = {
  inbox: m.email_inbox_folder_inbox,
  sent: m.email_inbox_folder_sent,
  spam: m.email_inbox_folder_spam,
  trash: m.email_inbox_folder_trash,
  archive: m.email_inbox_folder_archive,
}

export function labelDot(color: LabelColor): string {
  return LABEL_DOTS[color]
}
