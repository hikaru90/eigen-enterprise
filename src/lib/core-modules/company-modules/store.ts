import type { StoreModule, StoreSubmission } from '../../module-hub/store-wire'
import type { CompanyModulesRuntime } from './service'
import type { ImportedModule, StoreDetail, StoreEntry, StoreListing } from './store-types'
import { KernelError } from '$lib/kernel/errors'
import { CORE_EVENTS } from '$lib/kernel/event-catalog'
import type { ModuleRecord, PublishedVersion } from '$lib/kernel/module-host/types'
import type { ToolPrincipal } from '$lib/kernel/types'
import { CORE_UI_SLOTS } from '$lib/kernel/ui-slots'
import { CORE_API_VERSION } from '../../../../contracts/core-api-version'
import { bundleFileText, ModuleBundleError, readBundle, sha256Hex, type BundleEntry } from '../../../../contracts/module-bundle'
import {
  canonicalManifestJson,
  manifestCatalogGaps,
  manifestSha256,
  MODULE_MANIFEST_FILE,
  moduleIdSchema,
  safeParseModuleManifest,
  safeParseModuleManifestYaml,
  satisfiesCoreApi,
  type ModuleManifestV1,
} from '../../../../contracts/module-manifest'
import { verifyReceipt } from '../../../../contracts/module-receipt'
import { decodeArchive, unpackModule } from './archive'
import { hubKernelError } from './ports'
import { grantsOf } from './widening'

/**
 * The module store on this server (plan/phase-module-store.md): what the store has next to what is
 * installed here, installing and updating, a module file someone dropped, and adding a module made
 * here to the store. Nothing from the hub is believed as sent: the receipt must be signed by a hub
 * key this server trusts and must pin the manifest and the bundle, before anything is recorded.
 */

/** MAJOR.MINOR.PATCH, compared as numbers. */
export function compareVersions(a: string, b: string): number {
  const x = a.split('.').map(Number)
  const y = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! - y[i]!
  return 0
}

type Here = { record: ModuleRecord | null; own: boolean }

export class ModuleStoreService {
  /** Ids with an install or import under way: a second one is told so instead of racing it. */
  private readonly busy = new Set<string>()

  constructor(
    private readonly rt: CompanyModulesRuntime,
    /** `modules.publish` (the owner's sharing OK included). */
    private readonly publish: (by: ToolPrincipal, id: string, commit: string) => Promise<PublishedVersion>,
  ) {}

  async list(): Promise<StoreListing> {
    const { modules, submissions } = await this.rt.storeHub.list()
    const records = new Map((await this.rt.store.list()).map((r) => [r.id, r]))
    const entries = await Promise.all(modules.map(async (m) => entryOf(m, await this.here(m.module_id, records.get(m.module_id) ?? null))))
    return { modules: entries, submissions }
  }

  async get(id: string): Promise<StoreDetail> {
    const { module, manifest } = await this.offered(id)
    const record = await this.rt.store.get(id)
    return {
      entry: entryOf(module, await this.here(id, record)),
      grants: grantsOf(record?.commit ? record.manifest : null, manifest),
      provides: manifest.provides.tools.map((t) => ({ name: t.name, summary: t.summary })),
      problem: this.problemOf(manifest),
    }
  }

  /**
   * Installs or updates to exactly `version`, the one the person saw. The registry lets a call in
   * only on a person's own decision (approvalAlways, tools.ts).
   */
  async install(by: ToolPrincipal, id: string, version: string): Promise<{ id: string; version: string; state: ModuleRecord['state']; sentence: string | null }> {
    return this.alone(id, async () => {
      const { module, manifest, receipt } = await this.offered(id)
      if (module.version !== version) {
        throw new KernelError('invalid_input', `The store now has ${manifest.name} ${module.version}, not ${version}. Look at it again before you install it.`, {
          module: id,
          version: module.version,
        })
      }
      const before = await this.rt.store.get(id)
      const here = await this.here(id, before)
      const action = entryOf(module, here).action
      if (action === 'blocked') {
        throw new KernelError('invalid_input', `This server has a module of its own called “${id}”, so the one from the store can't be installed.`, { module: id })
      }
      if (action === 'installed') {
        throw new KernelError('invalid_input', `${manifest.name} ${before?.manifest?.version ?? version} is installed already.`, { module: id })
      }
      // The id must still be the same publisher's: by the signed receipts, not by what the hub says.
      const known = here.own ? (await this.rt.store.versions(id)).map((v) => v.receipt.installId) : before?.receipt ? [before.receipt.installId] : []
      if ((here.own || before?.receipt) && !known.includes(receipt.installId)) {
        throw new KernelError('invalid_input', `The store's ${manifest.name} comes from another publisher than the one on this server, so it was not installed.`, { module: id })
      }
      const problem = this.problemOf(manifest)
      if (problem) throw new KernelError('invalid_input', problem, { module: id })
      await this.checkBundle(id, manifest, receipt.bundleSha256)

      const published: PublishedVersion = {
        moduleId: id,
        commit: receipt.commit,
        version: manifest.version,
        bundleSha256: receipt.bundleSha256,
        manifest,
        receipt,
        publishedAt: receipt.issuedAt,
      }
      const recorded = await this.rt.store.version(id, receipt.commit)
      if (recorded && recorded.bundleSha256 !== receipt.bundleSha256) {
        throw new KernelError('module_unreceipted', `The store's ${manifest.name} ${version} is not the code this server knows under that version.`, { module: id })
      }
      if (!recorded) await this.rt.store.addVersion(published)
      const after = before
        ? await this.rt.host.deploy(published, by.id)
        : await this.rt.host.install(newRecord(id, by.id, here.own ? 'own' : 'store'), published, by.id)
      return { id, version: manifest.version, state: after.state, sentence: after.reason }
    })
  }

  /** `modules.import`: a dropped module file becomes a commit in the module repo; nothing runs, nothing is shared. */
  async import(by: ToolPrincipal, input: { archiveB64: string; filename: string }): Promise<ImportedModule> {
    const files = unpackModule(decodeArchive(input.archiveB64))
    const manifest = manifestOf(files.find((f) => f.path === MODULE_MANIFEST_FILE)!.content)
    const { id, name, description, version } = manifest
    return this.alone(id, async () => {
      const record = await this.rt.store.get(id)
      if (record?.origin === 'store') {
        throw new KernelError('invalid_input', `“${id}” is installed from the store, so a file can't replace it.`, { module: id })
      }
      const last = await this.rt.repo.lastCommit(id)
      if (last !== null) {
        const current = await this.currentVersion(id, last)
        if (compareVersions(version, current) <= 0) {
          throw new KernelError('invalid_input', `This server has “${id}” ${current} already. Give the new one a higher version in ${MODULE_MANIFEST_FILE}.`, {
            module: id,
            version: current,
          })
        }
      }
      const { commit } = await this.rt.repo.replace(id, files, `Import ${name} ${version} from ${input.filename}`, await this.rt.authorOf(by.id))
      if (!record) await this.rt.store.create(newRecord(id, by.id, 'own'))
      return { id, name, description, version, commit }
    })
  }

  /** Publishes the commit if it has no receipt yet, then submits it for the makers' review. */
  async add(by: ToolPrincipal, id: string, commit: string, publisher: string): Promise<{ submission: StoreSubmission }> {
    const version = await this.publish(by, id, commit)
    return { submission: await this.rt.storeHub.submit({ moduleId: id, bundleSha256: version.bundleSha256, publisher }) }
  }

  async withdraw(id: string): Promise<{ id: string; withdrawn: true }> {
    await this.rt.storeHub.withdraw(id)
    return { id, withdrawn: true }
  }

  // ─── Pieces ────────────────────────────────────────────────────────────────

  /** What this server has under the id. A removed own module keeps its code, so its id stays taken. */
  private async here(id: string, record: ModuleRecord | null): Promise<Here> {
    if (record) return { record, own: record.origin === 'own' }
    return { record, own: moduleIdSchema.safeParse(id).success && (await this.rt.repo.exists(id)) }
  }

  /** The store's module now, its receipt checked: signed by a trusted hub key, for this module, version, bundle and manifest. */
  private async offered(id: string) {
    const answer = await this.rt.storeHub.module(id)
    const untrusted = (detail: string): never => {
      throw new KernelError('module_unreceipted', `The store's “${id}” does not match its signed receipt, so it can't be installed.`, { module: id, detail })
    }
    const verdict = verifyReceipt(answer.receipt, await this.rt.hubKeys())
    if (!verdict.ok) return untrusted(verdict.problem)
    const parsed = safeParseModuleManifest(answer.manifest)
    if (!parsed.ok) {
      const p = parsed.problems[0]!
      throw new KernelError('invalid_input', `This server can't read what “${id}” asks for. It may need a newer eigenEnterprise.`, { module: id, detail: `${p.path}: ${p.message}` })
    }
    const { receipt } = verdict
    const { manifest } = parsed
    const { module } = answer
    if (manifest.id !== id || receipt.moduleId !== id) untrusted('another module id')
    if (manifest.version !== module.version || receipt.version !== module.version) untrusted('another version')
    if (receipt.bundleSha256 !== module.bundle_sha256) untrusted('another bundle')
    if (receipt.manifestSha256 !== manifestSha256(manifest)) untrusted('another manifest')
    return { module, manifest, receipt }
  }

  /** Why the module cannot run here, as a sentence; null = it can. */
  private problemOf(manifest: ModuleManifestV1): string | null {
    const wanted = manifest.requires['core-api']
    if (!satisfiesCoreApi(wanted, CORE_API_VERSION)) {
      return `${manifest.name} is made for another version of eigenEnterprise (it needs ${wanted}, this server has ${CORE_API_VERSION}).`
    }
    const gaps = manifestCatalogGaps(manifest, {
      tools: this.rt.coreTools(),
      events: Object.keys(CORE_EVENTS),
      slots: CORE_UI_SLOTS.map((s) => s.name),
    })
    return gaps.length === 0 ? null : `${manifest.name} needs something this server does not have: ${gaps.map((g) => g.slice(g.indexOf(':') + 1)).join(', ')}.`
  }

  /** The bundle's bytes are the receipted ones, and the module.yaml inside is the manifest the person saw. */
  private async checkBundle(id: string, manifest: ModuleManifestV1, sha256: string): Promise<void> {
    const tampered = (detail: string): never => {
      throw new KernelError('module_unreceipted', `The code the store sent for ${manifest.name} is not the code that was approved, so it was not installed.`, { module: id, detail })
    }
    let bytes: Uint8Array
    try {
      bytes = await this.rt.publish.fetchBundle(sha256)
    } catch (err) {
      throw hubKernelError(err, id)
    }
    if (sha256Hex(bytes) !== sha256) tampered('sha256')
    let entries: BundleEntry[]
    try {
      entries = readBundle(bytes).entries
    } catch (err) {
      if (err instanceof ModuleBundleError) return tampered(err.message)
      throw err
    }
    const inside = safeParseModuleManifestYaml(bundleFileText(entries, MODULE_MANIFEST_FILE)!)
    if (!inside.ok || canonicalManifestJson(inside.manifest) !== canonicalManifestJson(manifest)) tampered(MODULE_MANIFEST_FILE)
  }

  private async currentVersion(id: string, commit: string): Promise<string> {
    try {
      return (await this.rt.repo.manifest(id, commit)).version
    } catch (err) {
      throw new KernelError('invalid_input', `This server has a module “${id}” whose ${MODULE_MANIFEST_FILE} can't be read. Fix or commit that one first.`, {
        module: id,
        detail: (err as Error).message,
      })
    }
  }

  private async alone<T>(id: string, run: () => Promise<T>): Promise<T> {
    if (this.busy.has(id)) throw new KernelError('run_in_progress', `“${id}” is being installed or imported right now.`, { module: id })
    this.busy.add(id)
    try {
      return await run()
    } finally {
      this.busy.delete(id)
    }
  }
}

function entryOf(m: StoreModule, here: Here): StoreEntry {
  const installedVersion = here.record?.commit ? (here.record.manifest?.version ?? null) : null
  const action: StoreEntry['action'] =
    here.own && !m.mine
      ? 'blocked'
      : installedVersion === null
        ? 'install'
        : compareVersions(m.version, installedVersion) > 0
          ? 'update'
          : 'installed'
  return {
    id: m.module_id,
    name: m.name,
    description: m.description,
    publisher: m.publisher,
    version: m.version,
    updatedAt: m.updated_at,
    installs: m.installs,
    mine: m.mine,
    installedVersion,
    action,
  }
}

function manifestOf(content: Uint8Array): ModuleManifestV1 {
  let source: string
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(content)
  } catch {
    throw new KernelError('invalid_input', `${MODULE_MANIFEST_FILE} is not a text file.`)
  }
  const parsed = safeParseModuleManifestYaml(source)
  if (parsed.ok) return parsed.manifest
  const p = parsed.problems[0]!
  throw new KernelError('invalid_input', `${MODULE_MANIFEST_FILE} is not valid: ${p.path ? `${p.path}: ` : ''}${p.message}.`, { problems: parsed.problems })
}

/** A module that is known here and has never run. */
export function newRecord(id: string, ownerUserId: string, origin: ModuleRecord['origin']): ModuleRecord {
  return {
    id,
    ownerUserId,
    origin,
    manifest: null,
    receipt: null,
    commit: null,
    bundleSha256: null,
    state: 'unpublished',
    reason: null,
    stateSince: new Date().toISOString(),
    firstDeployedAt: null,
    deployedFrom: null,
    deployedBy: null,
    pendingDeploy: null,
  }
}
