import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { driveJson, driveService, requestActor } from '../../../../../../seam'
import { exportArtifactPdf } from '../../../../../../artifact-tools'

/** POST: Export PDF — saves `<name>.pdf` next to the artifact (= artifacts.export_pdf). */
export const POST: RequestHandler = async (event) =>
  driveJson(event, async () => exportArtifactPdf(await driveService(), requestActor(event), event.params.id, undefined))
