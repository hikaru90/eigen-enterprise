import type { OfficeKind } from 'eigen-sdk/official/ui'
import type { Component } from 'svelte'
import type { DriveItem } from '../client/api'

/**
 * What the Drive's file page hands an office viewer. The viewer loads the
 * bytes itself (`driveApi.readBytes`) and, when `canEdit`, saves through
 * `createOfficeEditSession` (./edit-session.ts).
 */
export type OfficeViewerProps = {
  fileId: string
  name: string
  /** The file's format as the page decided it (name and stored type); the .xls/.ods viewer needs it. */
  kind?: OfficeKind
  /** Edit access and not archived: the viewer may offer editing. */
  canEdit: boolean
  /** The edit-lock heartbeat interval (W-6). */
  heartbeatMs: number
  /**
   * The file's folder (null: top level), where new files go — the pages a PDF
   * viewer extracts or splits off land next to the file. The page may omit it
   * (unknown): then such actions stay off rather than guess.
   */
  folderId?: string | null
  /**
   * The signed-in member: the author written into comments, replies and
   * tracked changes. Omitted (unknown): commenting and tracking stay off
   * rather than write an anonymous author.
   */
  author?: { id: string; name: string }
  /** After a save: the file as the server has it now (size, changed time). */
  onsaved?: (file: DriveItem) => void
}

export type OfficeViewerModule = { default: Component<OfficeViewerProps> }

/**
 * Each format's viewer, loaded only when such a file is opened. A format
 * joins with its first milestone (plan/phase-office-files.md); until then
 * the file page keeps its old preview (the browser's PDF viewer; Word and
 * PowerPoint download).
 */
export const OFFICE_VIEWERS: Partial<Record<OfficeKind, () => Promise<OfficeViewerModule>>> = {
  pdf: () => import('./pdf/pdf-viewer.svelte'),
  docx: () => import('./docx/docx-viewer.svelte'),
  pptx: () => import('./pptx/pptx-viewer.svelte'),
  xlsx: () => import('./xlsx/xlsx-editor.svelte'),
  xls: () => import('./xlsx/legacy-sheet-viewer.svelte'),
  ods: () => import('./xlsx/legacy-sheet-viewer.svelte'),
}
