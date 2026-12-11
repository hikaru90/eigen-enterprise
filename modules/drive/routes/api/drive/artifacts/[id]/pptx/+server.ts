import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { driveJson, driveService, requestActor } from '../../../../../../seam'
import { exportArtifactPptx } from '../../../../../../artifact-tools'

/** POST: Export PowerPoint — saves `<name>.pptx` next to the deck (= artifacts.export_pptx). */
export const POST: RequestHandler = async (event) =>
  driveJson(event, async () => exportArtifactPptx(await driveService(), requestActor(event), event.params.id, undefined))
