import { getPort } from '$lib/module-host/ports'
import type { DriveFilesPort } from '$lib/ports/drive'

/**
 * The live Drive for core code (Memory's documents, the Drive area's header): port `drive.files`
 * (plan/phase-module-releases.md §11), looked up at call time so a Drive version swap is picked up.
 * Drive not loaded or switched off → `port_unavailable`, loudly (never a silent fallback).
 */
export function driveFiles(): Promise<DriveFilesPort> {
  return getPort<DriveFilesPort>('drive.files')
}
