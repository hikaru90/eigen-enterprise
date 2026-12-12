import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CORE_API_VERSION } from '../core-api-version'
import { createBundle, type BundleFile } from '../module-bundle'
import { parseModuleManifestYaml } from '../module-manifest'

/**
 * Module bundles for the core's specs of the box's side of the module hub (the publish client, the
 * mock hub): the contract's hello fixture module (contracts/fixtures/modules/hello) packed with the
 * bundle contract. The hub's own fixtures live in the module-hub repo (hikaru90/ee-mod-module-hub).
 */
export const HELLO_DIR = join(import.meta.dirname, 'modules/hello')
export const COMMIT_TIME = new Date('2026-11-24T09:00:00Z')
export const COMMIT_A = 'a'.repeat(40)
export const COMMIT_B = 'b'.repeat(40)

/** The hello folder's files, editable per spec. */
export function helloFiles(): BundleFile[] {
  return readdirSync(HELLO_DIR)
    .sort()
    .map((name) => ({ path: name, content: new Uint8Array(readFileSync(join(HELLO_DIR, name))) }))
}

/** A bundle of `files`, with its manifest parsed from their module.yaml. */
export function bundleOf(files: BundleFile[] = helloFiles(), time = COMMIT_TIME) {
  const { bytes, sha256 } = createBundle(files, time)
  const yaml = new TextDecoder().decode(files.find((f) => f.path === 'module.yaml')!.content)
  return { bytes, sha256, manifest: JSON.parse(JSON.stringify(parseModuleManifestYaml(yaml))) as Record<string, unknown> }
}

/** Replaces (or adds) one file. */
export function withFile(files: BundleFile[], path: string, text: string): BundleFile[] {
  const content = new TextEncoder().encode(text)
  return [...files.filter((f) => f.path !== path), { path, content }]
}

/** A publish body (hubModulePublishV1) for a bundle. */
export function publishBody(b: { bytes: Uint8Array; sha256: string; manifest: Record<string, unknown> }, over: Record<string, unknown> = {}) {
  return JSON.stringify({
    v: 1,
    module_id: b.manifest.id,
    version: b.manifest.version,
    commit: COMMIT_A,
    bundle_sha256: b.sha256,
    manifest: b.manifest,
    bundle_b64: Buffer.from(b.bytes).toString('base64'),
    core_api: CORE_API_VERSION,
    app_version: '0.6.0',
    ...over,
  })
}
