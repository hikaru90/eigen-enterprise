import { SENDING_STALE_MS, type DraftFile, type DraftRow, type DraftStore } from './draft-store'

/** In-memory DraftStore for unit tests (same semantics as the DB store); `notified` stands in for pg_notify. */
export function memoryDraftStore(notified: string[] = []): DraftStore & { rows: Map<string, DraftRow>; allFiles: Map<string, DraftFile> } {
  const rows = new Map<string, DraftRow>()
  const allFiles = new Map<string, DraftFile>()
  const copy = <T>(v: T): T => structuredClone(v)
  const filesOf = (draftId: string) => [...allFiles.values()].filter((f) => f.draftId === draftId).sort((a, b) => a.position - b.position)
  const sending = (r: DraftRow, now: Date) => r.sendingAt !== null && r.sendingAt.getTime() >= now.getTime() - SENDING_STALE_MS
  const addFiles = (files: DraftFile[]) => {
    for (const f of files) {
      if (filesOf(f.draftId).some((x) => x.position === f.position)) throw new Error(`draft ${f.draftId} already has a file at ${f.position}`)
      allFiles.set(f.id, copy(f))
    }
  }
  const drop = (id: string) => {
    rows.delete(id)
    for (const f of filesOf(id)) allFiles.delete(f.id)
  }
  return {
    rows,
    allFiles,
    async insert(row, files) {
      if (rows.has(row.id)) throw new Error(`draft ${row.id} exists`)
      rows.set(row.id, copy(row))
      addFiles(files)
      notified.push(row.mailboxId)
    },
    async get(id) {
      const r = rows.get(id)
      return r ? copy(r) : null
    },
    async list(mailboxId, limit) {
      return [...rows.values()]
        .filter((r) => r.mailboxId === mailboxId && !r.suggested)
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || b.id.localeCompare(a.id))
        .slice(0, limit)
        .map((r) => ({ ...copy(r), hasAttachments: filesOf(r.id).length > 0 }))
    },
    async count(mailboxId) {
      return [...rows.values()].filter((r) => r.mailboxId === mailboxId && !r.suggested).length
    },
    async forParents(ids) {
      return [...rows.values()].filter((r) => r.parentId !== null && ids.includes(r.parentId)).map(copy)
    },
    async attachments(draftId) {
      return filesOf(draftId).map(({ bytes: _b, ...meta }) => copy(meta))
    },
    async files(draftId) {
      return filesOf(draftId).map(copy)
    },
    async update(id, version, patch, files) {
      const r = rows.get(id)
      if (!r || r.version !== version || sending(r, patch.updatedAt)) return null
      const next: DraftRow = { ...r, ...copy(patch), suggested: false, version: version + 1, sendingAt: null }
      rows.set(id, next)
      for (const f of files.remove) if (allFiles.get(f)?.draftId === id) allFiles.delete(f)
      addFiles(files.add)
      notified.push(next.mailboxId)
      if (next.mailboxId !== r.mailboxId) notified.push(r.mailboxId)
      return copy(next)
    },
    async claimSending(id, version, at) {
      const r = rows.get(id)
      if (!r || r.version !== version || sending(r, at)) return false
      rows.set(id, { ...r, sendingAt: at })
      return true
    },
    async releaseSending(id) {
      const r = rows.get(id)
      if (r) rows.set(id, { ...r, sendingAt: null })
    },
    async delete(id, version) {
      const r = rows.get(id)
      if (!r || r.version !== version || r.sendingAt !== null) return false
      drop(id)
      notified.push(r.mailboxId)
      return true
    },
    async deleteSent(id) {
      const r = rows.get(id)
      if (!r) return
      drop(id)
      notified.push(r.mailboxId)
    },
    async adopt(id, version, by, at) {
      const r = rows.get(id)
      if (!r || r.version !== version || sending(r, at)) return null
      const next: DraftRow = { ...r, suggested: false, version: version + 1, updatedBy: by, updatedAt: at }
      rows.set(id, next)
      notified.push(next.mailboxId)
      return copy(next)
    },
    async dropSuggestions(ids) {
      for (const r of [...rows.values()]) {
        if (!r.suggested || r.parentId === null || !ids.includes(r.parentId) || r.sendingAt !== null) continue
        drop(r.id)
        notified.push(r.mailboxId)
      }
    },
  }
}
