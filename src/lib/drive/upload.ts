import { DriveApiError, formatSize, type DriveItem } from './api'

/**
 * What to upload into Drive, files or whole folders (from the pickers or
 * dropped from the desktop): the plan — every folder to recreate (parents
 * first) and every file with the folders it sits in. Running a plan is the
 * upload manager's (`upload-manager.ts`): in the background, a few files at a
 * time, each in its own request.
 */

/** One file and the folders it sits in, relative to where the upload lands (`[]`: right there). */
export type UploadEntry = { file: File; dirs: string[] }
export type UploadFailure = { path: string; reason: string }
/** What to create and upload: `folders` parents first; `failures` already known (unreadable items). */
export type UploadPlan = { folders: string[][]; files: UploadEntry[]; failures: UploadFailure[] }
/** A clash to ask about: the file's path in the upload, the server's sentence, the file that is there, and whether more files follow. */
export type UploadConflict = { path: string; name: string; message: string; existing: DriveItem; more: boolean }
/** The person's answer: `skip` is Cancel for this file; `all` answers every later clash the same way. */
export type ConflictDecision = { choice: 'replace' | 'keep_both' | 'skip'; all: boolean }
export type ConflictResolver = (conflict: UploadConflict) => Promise<ConflictDecision>

export const joined = (dirs: string[], name?: string) =>
  [...dirs, ...(name === undefined ? [] : [name])].join('/')

/** Picked files: from the folder picker each carries its path ("Trip/day 1/a.jpg"); plain picks have none. */
export function entriesFromPicked(files: File[]): UploadEntry[] {
  return files.map((file) => {
    const parts = file.webkitRelativePath ? file.webkitRelativePath.split('/').filter(Boolean) : []
    return { file, dirs: parts.slice(0, -1) }
  })
}

/** A dropped item, read while the drop event lasts (the browser empties `items` right after). */
export type DropSource =
  | { kind: 'file'; file: File }
  | { kind: 'dir'; entry: FileSystemDirectoryEntry }
  | { kind: 'unreadable'; name: string }

/** Call inside the drop handler itself: folders come as directory entries, files as themselves. */
export function droppedSources(data: DataTransfer): DropSource[] {
  const out: DropSource[] = []
  for (const item of [...data.items]) {
    if (item.kind !== 'file') continue
    const entry = item.webkitGetAsEntry()
    if (entry?.isDirectory) {
      out.push({ kind: 'dir', entry: entry as FileSystemDirectoryEntry })
      continue
    }
    const file = item.getAsFile()
    out.push(
      file ? { kind: 'file', file } : { kind: 'unreadable', name: entry?.name ?? 'A dropped item' },
    )
  }
  return out
}

export const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** All of a directory's children (readEntries hands them out in batches until an empty one). */
async function children(dir: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = dir.createReader()
  const all: FileSystemEntry[] = []
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((ok, fail) => reader.readEntries(ok, fail))
    if (batch.length === 0) return all
    all.push(...batch)
  }
}

/** Walks dropped folders into a plan: every folder (empty ones too), every file, and what couldn't be read. */
export async function collectDropped(sources: DropSource[]): Promise<UploadPlan> {
  const files: UploadEntry[] = []
  const folders: string[][] = []
  const failures: UploadFailure[] = []
  async function walk(dir: FileSystemDirectoryEntry, dirs: string[]) {
    folders.push(dirs)
    let list: FileSystemEntry[]
    try {
      list = await children(dir)
    } catch (err) {
      failures.push({ path: joined(dirs), reason: `Couldn’t read this folder: ${message(err)}` })
      return
    }
    for (const child of list) {
      if (child.isDirectory) await walk(child as FileSystemDirectoryEntry, [...dirs, child.name])
      else {
        try {
          const file = await new Promise<File>((ok, fail) =>
            (child as FileSystemFileEntry).file(ok, fail),
          )
          files.push({ file, dirs })
        } catch (err) {
          failures.push({
            path: joined(dirs, child.name),
            reason: `Couldn’t read this file: ${message(err)}`,
          })
        }
      }
    }
  }
  for (const source of sources) {
    if (source.kind === 'file') files.push({ file: source.file, dirs: [] })
    else if (source.kind === 'dir') await walk(source.entry, [source.entry.name])
    else failures.push({ path: source.name, reason: 'The browser didn’t hand over this item.' })
  }
  return planUpload(files, folders, failures)
}

/** The plan for these files: each folder they need (and `extraFolders`, e.g. empty ones) once, parents first. */
export function planUpload(
  files: UploadEntry[],
  extraFolders: string[][] = [],
  failures: UploadFailure[] = [],
): UploadPlan {
  const seen = new Map<string, string[]>()
  const add = (dirs: string[]) => {
    for (let depth = 1; depth <= dirs.length; depth++) {
      const path = dirs.slice(0, depth)
      seen.set(joined(path), path)
    }
  }
  for (const dirs of extraFolders) add(dirs)
  for (const entry of files) add(entry.dirs)
  const folders = [...seen.values()].sort((a, b) => a.length - b.length)
  return { folders, files, failures }
}

/** A refusal about this one item (bad name, too large); anything else stops the rest of its upload. */
export const aboutTheItem = (err: unknown) =>
  err instanceof DriveApiError && (err.status === 400 || err.status === 413)

/** Why this file was refused, in a sentence: the server's own, or for a bare 413 the request limit in front of it. */
export function refusalReason(err: unknown, file: File): string {
  if (err instanceof DriveApiError && err.status === 413 && err.code === null)
    return `“${file.name}” is ${formatSize(file.size)}, more than the server takes in one upload.`
  return message(err)
}
