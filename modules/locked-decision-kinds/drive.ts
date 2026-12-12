// COPY of decision-kinds.ts in hikaru90/ee-mod-drive (v1.1.0, pinned in modules.lock.json); only the import
// paths differ (eigen-sdk/official = contracts/sdk/official). The core's catalog needs the module's
// kinds at load, before any bundle is imported; modules/decision-kinds.spec.ts checks this copy against
// the locked bundle's text. Change it only together with a new pin of the module.
import type { DecisionKindSpecFull } from '../../contracts/sdk/official'

/**
 * Drive's decision kinds (plan/phase-company-brain.md §5).
 *
 * `drive.folder_fit` (wish b6549cf1, "sort loose files into folders"): does this loose file (one
 * at the top of a person's My drive) belong in this one of their folders? Which folder a file
 * belongs in is a closed set — the person's existing folders, or none — so it is Jev's, never a
 * name heuristic. The set differs per person, so the kind asks the fixed yes/no per folder: a
 * `batch` kind, ONE Jev call per file whose state is the file and which asks one question per
 * candidate folder (its path and what is in it). The folder with the most confident `fits` is
 * suggested; no `fits` at all is "none" (folder-suggest.ts).
 *
 * ENFORCED from the start: there is no current judge, and nothing is acted on without the
 * person anyway — a suggestion only moves the file when they accept it. Accepting labels the
 * decision `fits`, dismissing labels it `does_not_fit` (agreement in decisions.kinds).
 *
 * A plain spec (drive is on the SDK): the core's catalog (modules/decision-kinds.ts) makes it a kind,
 * checking `task` against its AI-usage tasks; the module asks through `decisionLabelsOf(ctx)`.
 *
 * Jev reads names, types and dates — never a file's content. The log keeps the ids and the
 * names (the owner and admins read it; names are what Drive shows them anyway), never more.
 */

export type FolderFitInput = {
  /** Whose My drive: the call is billed to them and they are the subject. */
  ownerId: string
  file: { id: string; name: string; type: string | null; dated: string | null }
  folder: {
    id: string
    /** "My drive / Projects / Acme". */
    path: string
    /** Live files directly in it. */
    files: number
    /** Up to FOLDER_FIT_SAMPLE_NAMES names of what is in it (files and subfolders). */
    sample: string[]
  }
}

export type FolderFitChoice = 'fits' | 'does_not_fit'

export const FOLDER_FIT_SAMPLE_NAMES = 12

const fileText = (f: FolderFitInput['file']) =>
  ['# The loose file', `Name: ${f.name}`, `Type: ${f.type ?? '(unknown)'}`, `Dated: ${f.dated ?? '(unknown)'}`].join('\n')

const folderText = (f: FolderFitInput['folder']) =>
  [
    '# The folder this question is about',
    `Path: ${f.path}`,
    `Files directly in it: ${f.files}`,
    `Some of what is in it:\n${f.sample.map((n) => `- ${n}`).join('\n') || '(empty)'}`,
  ].join('\n')

export const driveFolderFit: DecisionKindSpecFull<FolderFitInput, FolderFitChoice> = {
  id: 'drive.folder_fit',
  module: 'drive',
  title: 'Does this loose file belong in this folder?',
  instructions:
    'A member has files lying loose at the top of their Drive and wants them sorted into the folders they already have. Does this file belong in the folder below — would the member look for it there? Compare the file’s name, type and date with the folder’s path and what is already in it.',
  choices: ['fits', 'does_not_fit'],
  criteria: {
    fits: 'The file is about the same project, customer, topic, period or kind of document as the folder’s path and the files already in it, so the member would look for it there.',
    does_not_fit: 'The file is about something else than the folder’s path and contents, or nothing in its name, type or date ties it to this folder.',
  },
  status: 'enforced',
  lowConfidence: 0,
  task: 'drive.folder_suggest',
  state: (i) => [fileText(i.file), '', folderText(i.folder)].join('\n'),
  batch: {
    state: (i) => fileText(i.file),
    question: (i) => folderText(i.folder),
  },
  logInput: (i) => ({ fileId: i.file.id, fileName: i.file.name, folderId: i.folder.id, folderPath: i.folder.path }),
}
