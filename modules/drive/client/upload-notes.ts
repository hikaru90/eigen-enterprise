import type { UploadBatchView, UploadJob, UploadJobStatus } from './upload-manager'
import { m } from '$lib/paraglide/messages.js'

/** What a finished upload did, in a sentence or three ("Uploaded 2 files in 1 folder to Projects."). */
export function batchNote(batch: UploadBatchView, jobs: readonly UploadJob[]): string | null {
  const mine = jobs.filter((j) => j.batchId === batch.id && j.kind === 'file')
  const uploaded = mine.filter((j) => j.status === 'done' && j.outcome !== 'replaced').length
  const replaced = mine.filter((j) => j.status === 'done' && j.outcome === 'replaced').length
  const skipped = mine.filter((j) => j.status === 'skipped').length
  const files = (n: number) => (n === 1 ? m.drive_upload_files_one() : m.drive_upload_files_many({ count: n }))
  const said: string[] = []
  const what =
    uploaded > 0
      ? `${files(uploaded)}${
          batch.folders > 0
            ? ` ${batch.folders === 1 ? m.drive_upload_in_folders_one() : m.drive_upload_in_folders_many({ count: batch.folders })}`
            : ''
        }`
      : batch.folders > 0
        ? batch.folders === 1
          ? m.drive_upload_folders_one()
          : m.drive_upload_folders_many({ count: batch.folders })
        : null
  if (what)
    said.push(
      batch.targetName
        ? m.drive_upload_note_uploaded_to({ what, place: batch.targetName })
        : m.drive_upload_note_uploaded({ what }),
    )
  if (replaced > 0) said.push(m.drive_upload_note_replaced({ what: files(replaced) }))
  if (skipped > 0) said.push(m.drive_upload_note_skipped({ what: files(skipped) }))
  return said.length > 0 ? said.join(' ') : null
}

/** One row's state in words. */
export function jobStatusText(job: UploadJob): string {
  const by: Record<Exclude<UploadJobStatus, 'failed'>, () => string> = {
    queued: () => m.drive_upload_status_queued(),
    uploading: () =>
      m.drive_upload_status_uploading({
        percent: String(job.size > 0 ? Math.floor((job.loaded / job.size) * 100) : 0),
      }),
    asking: () => m.drive_upload_status_asking(),
    done: () =>
      job.kind === 'folder'
        ? m.drive_upload_status_folder_done()
        : job.outcome === 'replaced'
          ? m.drive_upload_status_replaced()
          : job.outcome === 'kept_both'
            ? m.drive_upload_status_kept_both()
            : m.drive_upload_status_done(),
    cancelled: () => m.drive_upload_status_cancelled(),
    skipped: () => m.drive_upload_status_skipped(),
  }
  return job.status === 'failed' ? (job.error ?? '') : by[job.status]()
}
