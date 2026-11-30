import type { RequestHandler } from '$lib/module-kit/types'
import { driveAppTool } from '../../../../../app-http'

/** DELETE → drive.app_stop by preview id: "Another app is running: <name>" → Stop it. */
export const DELETE: RequestHandler = (event) => driveAppTool(event, 'drive.app_stop', { preview_id: event.params.previewId })
