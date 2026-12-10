import { getPort } from '$lib/module-host/ports'
import type { DriveSideFilesPort } from '$lib/ports/drive'
import { emailPlatform, liveBaseBrand, liveOrigin } from '../service'
import { MailDesignService } from './service'
import { defaultMailDesignStore } from './store'

/**
 * The live Marketing mail design: Postgres rows, the bytes in Drive storage's `mail-assets` area
 * through Drive's `drive.side-files` port (looked up at call time, so email never reaches into
 * the drive module; Drive off → port_unavailable, loudly), the Brand through the kernel.
 */

/** Drive storage's mail-assets area (the disk, or the company's bucket once S3 is saved). */
export async function mailAssetBlobs() {
  return (await getPort<DriveSideFilesPort>('drive.side-files')).liveStore('mail-assets')
}

const host = globalThis as { __eeMailDesign?: MailDesignService }

export function mailDesign(): MailDesignService {
  host.__eeMailDesign ??= new MailDesignService({
    store: defaultMailDesignStore(),
    emailStore: emailPlatform().store,
    blobs: mailAssetBlobs,
    baseBrand: liveBaseBrand,
    origin: liveOrigin,
  })
  return host.__eeMailDesign
}
