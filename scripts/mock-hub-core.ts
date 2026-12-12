import {
  HUB_HEADERS,
  HUB_PATHS,
  hubContributionV1,
  hubRegisterV1,
  verifyHubRequest,
} from '$lib/contribute/contract'
/**
 * The mock central Contribute board's logic (scripts/mock-hub.ts serves it).
 * It speaks the hub API of src/lib/contribute/contract.ts with the
 * contract's own code — never a copy of it: register parses hubRegisterV1;
 * every other request must pass verifyHubRequest against the registered key
 * (401 otherwise, like the real hub); a PUT body must parse with the strict
 * hubContributionV1 (an extra key → 400); a DELETE must carry an empty body
 * (400 otherwise). Every request is recorded with its answer.
 *
 * The module hub endpoints (/api/hub/modules/*, plan/phase-upgrades-u2.md
 * §6.2) answer the hub's wire contract (src/lib/module-hub/contract.ts) in
 * memory: a signed request of a registered install (401 otherwise, 403 once
 * revoked), the strict publish and run bodies, the bundle read with the bundle
 * contract (its sha256 must be the one sent), the manifest sent parsed and
 * equal to the bundle's module.yaml, and the secrets scan — every problem
 * named in a 422, as the hub does — then a receipt signed with the TEST-ONLY
 * hub key (contracts/fixtures/module-hub-test-key.ts), which no real box
 * trusts. The real hub's six checks are the module-hub module's
 * (hikaru90/ee-mod-module-hub, pinned in modules.lock.json) and are specced in
 * its repo; this double is the box's counterpart for the core's specs and e2e.
 */
import {
  TEST_ONLY_MODULE_HUB_ORIGIN,
  TEST_ONLY_MODULE_HUB_PRIVATE_KEY_PKCS8,
} from '../contracts/fixtures/module-hub-test-key'
import { readBundle, ModuleBundleError, type BundleEntry } from '../contracts/module-bundle'
import { canonicalManifestJson, manifestSha256, MODULE_MANIFEST_FILE, safeParseModuleManifest, safeParseModuleManifestYaml } from '../contracts/module-manifest'
import { signReceipt, type ModuleReceiptV1 } from '../contracts/module-receipt'
import { scanSecrets } from './oss-operator-secret-keys.mjs'
import { bundleShaSchema, hubModulePublishV1, hubModuleRunV1, MODULE_HUB_PATHS, type HubProblem, type HubRunAnswer } from '../src/lib/module-hub/contract'
import { hubTraceBatchV1 } from '../src/lib/traces/payload'

export type MockHubRequest = {
  at: string
  method: string
  path: string
  installId: string | null
  body: string
  /** null: unsigned (register); otherwise whether verifyHubRequest held. */
  signatureOk: boolean | null
  status: number
  answer: Record<string, unknown>
}

/** The traces batch endpoint (the traces module's exporter, plan/traces-phone-home.md §2). */
const TRACES_PATH = '/api/hub/traces'

const contributionPath = new RegExp(`^${HUB_PATHS.contribution('([0-9a-f-]{36})').replace(/\//g, '\\/')}$`)
const installPath = new RegExp(`^${HUB_PATHS.install('([0-9a-f-]{36})').replace(/\//g, '\\/')}$`)

/** Product signals (plan/traces-phone-home.md T4): POST /api/hub/traces, DELETE it or /api/hub/traces/:batchId. */
const tracesBatchPath = /^\/api\/hub\/traces\/([0-9a-f-]{36})$/

type Answer = { status: number; answer: Record<string, unknown>; signatureOk: boolean | null; installId: string | null }

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body)
  } catch {
    return undefined
  }
}

type Headers = Record<string, string | string[] | undefined>

/** An answer of a module endpoint: JSON, or the bytes of a bundle. */
export type ModuleAnswer = { status: number; answer: Record<string, unknown> } | { status: number; bytes: Uint8Array }

const MODULE_PATH = /^\/api\/hub\/modules\//
const MODULE_BUNDLE_PATH = /^\/api\/hub\/modules\/bundles\/([^/]+)$/
const MODULE_RUN_PATH = /^\/api\/hub\/modules\/([^/]+)\/run$/

/** Whether a path is one of the module hub's (served by receiveModules). */
export const isModulePath = (path: string) => MODULE_PATH.test(path)

/** One mock hub's state and its request handler (pure: no sockets), so it is unit-tested. */
export function createMockHub(now: () => number = Date.now, opts: { origin?: string } = {}) {
  const installs = new Map<string, string>() // install id → public key (SPKI DER, base64)
  const revoked = new Set<string>() // install ids the central board revoked
  const contributions = new Map<string, unknown>() // `${installId}/${remoteId}` → payload
  const traceBatches = new Map<string, unknown>() // `${installId}/${batchId}` → the strict batch
  const requests: MockHubRequest[] = []
  // The module hub's state: published versions by bundle sha256, their bytes, the runs reported.
  type Version = { installId: string; moduleId: string; version: string; commit: string; receipt: ModuleReceiptV1 }
  const versions = new Map<string, Version>()
  const bundles = new Map<string, Uint8Array>()
  const runs = new Map<string, { installId: string; bundleSha256: string; version: string; state: string; reportedAt: string }>()
  const summaryQueue: string[] = []

  function handle(method: string, path: string, headers: Headers, body: string): Answer {
    if (method === 'POST' && path === HUB_PATHS.register) {
      const reg = hubRegisterV1.safeParse(parseJson(body))
      if (!reg.success) return { status: 400, answer: { error: reg.error.issues[0]?.message ?? 'invalid' }, signatureOk: null, installId: null }
      const known = installs.get(reg.data.install_id)
      if (known && known !== reg.data.public_key)
        return { status: 409, answer: { error: 'another key' }, signatureOk: null, installId: reg.data.install_id }
      installs.set(reg.data.install_id, reg.data.public_key)
      return { status: known ? 200 : 201, answer: { registered: true, install_id: reg.data.install_id }, signatureOk: null, installId: reg.data.install_id }
    }

    const contribution = contributionPath.exec(path)
    const install = installPath.exec(path)
    const traces = path === TRACES_PATH
    const traceBatch = tracesBatchPath.exec(path)
    if (!contribution && !install && !traces && !traceBatch) return { status: 404, answer: { error: `mock hub has no route for ${method} ${path}` }, signatureOk: null, installId: null }

    const header = (name: string) => {
      const v = headers[name]
      return Array.isArray(v) ? v[0] : v
    }
    const installId = header(HUB_HEADERS.install) ?? null
    const publicKey = installId ? installs.get(installId) : undefined
    if (!installId || !publicKey) return { status: 401, answer: { error: 'unknown install: register first' }, signatureOk: false, installId }
    const verdict = verifyHubRequest({
      method,
      path,
      body,
      headers: {
        [HUB_HEADERS.install]: installId,
        [HUB_HEADERS.timestamp]: header(HUB_HEADERS.timestamp),
        [HUB_HEADERS.signature]: header(HUB_HEADERS.signature),
      },
      publicKey,
      now: now(),
    })
    if (!verdict.ok) return { status: 401, answer: { error: `request not accepted: ${verdict.reason}` }, signatureOk: false, installId }
    const ok = (status: number, answer: Record<string, unknown>): Answer => ({ status, answer, signatureOk: true, installId })

    if (traces || traceBatch) {
      if (method === 'POST' && traces) {
        // The strict Tier A schema, the hub's own: an extra key anywhere is a 400.
        const p = hubTraceBatchV1.safeParse(parseJson(body))
        if (!p.success) return ok(400, { error: `invalid body: ${p.error.issues[0]?.path.join('.')}: ${p.error.issues[0]?.message ?? 'does not match'}` })
        const key = `${installId}/${p.data.batch_id}`
        const created = !traceBatches.has(key)
        traceBatches.set(key, p.data)
        return ok(created ? 201 : 200, { outcome: created ? 'created' : 'duplicate', spans: p.data.spans.length })
      }
      if (method === 'DELETE') {
        if (body !== '') return ok(400, { error: 'a DELETE carries no body' })
        let deleted = 0
        for (const key of [...traceBatches.keys()])
          if ((traceBatch ? key === `${installId}/${traceBatch[1]}` : key.startsWith(`${installId}/`)) && traceBatches.delete(key)) deleted++
        return ok(200, { deleted })
      }
      return ok(405, { error: `mock hub: ${method} is not allowed on ${path}` })
    }
    if (method === 'DELETE') {
      if (body !== '') return ok(400, { error: 'a DELETE carries no body' })
      if (install) {
        if (install[1] !== installId) return ok(403, { error: 'an install can only withdraw itself' })
        let deleted = 0
        for (const key of [...contributions.keys()]) if (key.startsWith(`${installId}/`) && contributions.delete(key)) deleted++
        return ok(200, { deleted })
      }
      return ok(200, { deleted: contributions.delete(`${installId}/${contribution![1]}`) })
    }
    if (method === 'PUT' && contribution) {
      const p = hubContributionV1.safeParse(parseJson(body))
      if (!p.success) return ok(400, { error: `invalid body: ${p.error.issues[0]?.message ?? 'does not match'}` })
      if (p.data.remote_id !== contribution[1]) return ok(400, { error: 'remote_id in the body is not the id in the path' })
      const key = `${installId}/${p.data.remote_id}`
      const created = !contributions.has(key)
      contributions.set(key, p.data)
      return ok(created ? 201 : 200, { outcome: created ? 'created' : 'updated' })
    }
    return ok(405, { error: `mock hub: ${method} is not allowed on ${path}` })
  }

  /** Handle and record one request. */
  function receive(method: string, path: string, headers: Headers, body: string): Answer {
    const out = handle(method, path, headers, body)
    requests.push({ at: new Date(now()).toISOString(), method, path, installId: out.installId, body, signatureOk: out.signatureOk, status: out.status, answer: out.answer })
    return out
  }

  /** A module endpoint's caller: a registered install's valid signature (401), not revoked (403). */
  function moduleCaller(method: string, path: string, headers: globalThis.Headers, body: string): { installId: string } | ModuleAnswer {
    const installId = headers.get(HUB_HEADERS.install)
    const publicKey = installId ? installs.get(installId) : undefined
    if (!installId || !publicKey) return { status: 401, answer: { error: 'unknown install: register first', code: 'unauthorized' } }
    const verdict = verifyHubRequest({
      method,
      path,
      body,
      headers: {
        [HUB_HEADERS.install]: installId,
        [HUB_HEADERS.timestamp]: headers.get(HUB_HEADERS.timestamp) ?? undefined,
        [HUB_HEADERS.signature]: headers.get(HUB_HEADERS.signature) ?? undefined,
      },
      publicKey,
      now: now(),
    })
    if (!verdict.ok) return { status: 401, answer: { error: `request not accepted: ${verdict.reason}`, code: 'unauthorized' } }
    if (revoked.has(installId)) return { status: 403, answer: { error: 'this install was revoked by the central board', code: 'forbidden' } }
    return { installId }
  }

  const invalid = (error: string): ModuleAnswer => ({ status: 400, answer: { error, code: 'invalid' } })
  const refused = (problems: HubProblem[]): ModuleAnswer => ({
    status: 422,
    answer: { error: `the module hub refused this bundle: ${problems.length} problem${problems.length === 1 ? '' : 's'}`, code: 'refused', problems },
  })

  /** The problems of a publish this double checks (bundle, manifest, secrets), all of them. */
  function publishProblems(p: ReturnType<typeof hubModulePublishV1.parse>, bytes: Uint8Array): HubProblem[] {
    const problems: HubProblem[] = []
    let entries: BundleEntry[] = []
    try {
      const read = readBundle(bytes)
      entries = read.entries
      if (read.sha256 !== p.bundle_sha256)
        problems.push({ check: 'bundle', message: `the bundle's sha256 is ${read.sha256}, not the bundle_sha256 sent (${p.bundle_sha256})` })
    } catch (err) {
      if (!(err instanceof ModuleBundleError)) throw err
      for (const bp of err.problems) problems.push({ check: 'bundle', ...(bp.path ? { path: bp.path } : {}), message: bp.message })
    }
    const sent = safeParseModuleManifest(p.manifest)
    if (!sent.ok) for (const mp of sent.problems) problems.push({ check: 'manifest', path: `manifest.${mp.path}`, message: mp.message })
    const files = entries.filter((e): e is Extract<BundleEntry, { type: 'file' }> => e.type === 'file')
    const yaml = files.find((f) => f.path === MODULE_MANIFEST_FILE)
    if (yaml && sent.ok) {
      const inBundle = safeParseModuleManifestYaml(new TextDecoder().decode(yaml.content))
      if (!inBundle.ok || canonicalManifestJson(inBundle.manifest) !== canonicalManifestJson(sent.manifest))
        problems.push({ check: 'manifest', path: MODULE_MANIFEST_FILE, message: "the bundle's module.yaml differs from the manifest sent" })
    }
    for (const f of files)
      for (const finding of scanSecrets(new TextDecoder().decode(f.content)))
        problems.push({ check: 'secrets', path: f.path, line: finding.line, message: finding.message })
    return problems
  }

  async function answerModules(method: string, path: string, headers: globalThis.Headers, body: string): Promise<ModuleAnswer> {
    const bundle = MODULE_BUNDLE_PATH.exec(path)
    const run = MODULE_RUN_PATH.exec(path)
    const known = (method === 'POST' && path === MODULE_HUB_PATHS.publish) || (method === 'GET' && bundle) || (method === 'PUT' && run)
    if (!known) return { status: 404, answer: { error: `mock hub has no route for ${method} ${path}` } }
    const caller = moduleCaller(method, path, headers, body)
    if ('status' in caller) return caller
    const json = parseJson(body)

    if (method === 'POST') {
      const p = hubModulePublishV1.safeParse(json)
      if (!p.success) return invalid(`invalid body: ${p.error.issues[0]?.path.join('.') || '(root)'}: ${p.error.issues[0]?.message ?? 'does not match'}`)
      const bytes = new Uint8Array(Buffer.from(p.data.bundle_b64, 'base64'))
      const problems = publishProblems(p.data, bytes)
      if (problems.length > 0) return refused(problems)
      const existing = versions.get(p.data.bundle_sha256)
      if (existing) {
        if (existing.installId !== caller.installId || existing.moduleId !== p.data.module_id || existing.commit !== p.data.commit)
          return { status: 409, answer: { error: 'this bundle is already published as another module or commit', code: 'conflict', problems: [{ check: 'bundle', message: 'already published as another module or commit' }] } }
        summaryQueue.push(p.data.bundle_sha256)
        return { status: 200, answer: { receipt: existing.receipt } }
      }
      const receipt = signReceipt(
        {
          hub: opts.origin ?? TEST_ONLY_MODULE_HUB_ORIGIN,
          installId: caller.installId,
          moduleId: p.data.module_id,
          version: p.data.version,
          commit: p.data.commit,
          bundleSha256: p.data.bundle_sha256,
          manifestSha256: manifestSha256(p.data.manifest),
          coreApi: p.data.core_api,
          license: 'Apache-2.0',
          deprecatedUses: [],
          issuedAt: new Date(now()).toISOString(),
        },
        TEST_ONLY_MODULE_HUB_PRIVATE_KEY_PKCS8,
      )
      versions.set(p.data.bundle_sha256, { installId: caller.installId, moduleId: p.data.module_id, version: p.data.version, commit: p.data.commit, receipt })
      bundles.set(p.data.bundle_sha256, bytes)
      summaryQueue.push(p.data.bundle_sha256)
      return { status: 201, answer: { receipt } }
    }

    if (method === 'GET') {
      if (body !== '') return invalid('a GET carries no body')
      const sha = bundle![1]!
      if (!bundleShaSchema.safeParse(sha).success) return invalid('the bundle sha256 in the path is not 64 lowercase hex')
      const bytes = bundles.get(sha)
      if (!bytes) return { status: 404, answer: { error: `no published bundle ${sha.slice(0, 12)} on the module hub`, code: 'not_found' } }
      return { status: 200, bytes }
    }

    const p = hubModuleRunV1.safeParse(json)
    if (!p.success) return invalid(`invalid body: ${p.error.issues[0]?.path.join('.') || '(root)'}: ${p.error.issues[0]?.message ?? 'does not match'}`)
    const moduleId = run![1]!
    const version = versions.get(p.data.bundle_sha256)
    if (!version) return { status: 404, answer: { error: `no published bundle ${p.data.bundle_sha256.slice(0, 12)} on the module hub`, code: 'not_found' } }
    if (version.moduleId !== moduleId) return invalid(`bundle ${p.data.bundle_sha256.slice(0, 12)} is module ${version.moduleId}, not ${moduleId}`)
    runs.set(`${caller.installId}/${moduleId}`, { installId: caller.installId, bundleSha256: p.data.bundle_sha256, version: version.version, state: p.data.state, reportedAt: new Date(now()).toISOString() })
    const answer: HubRunAnswer = {
      module_id: moduleId,
      runs: [...runs.values()]
        .filter((r) => versions.get(r.bundleSha256)?.moduleId === moduleId && versions.get(r.bundleSha256)?.installId === version.installId)
        .map((r) => ({ install_id: r.installId, bundle_sha256: r.bundleSha256, version: r.version, state: r.state as HubRunAnswer['runs'][number]['state'], reported_at: r.reportedAt })),
    }
    return { status: 200, answer }
  }

  /** Handle and record one request to a module endpoint (the hub's wire contract, in memory). */
  async function receiveModules(method: string, path: string, headers: Headers, body: string): Promise<ModuleAnswer> {
    const h = new globalThis.Headers()
    for (const [k, v] of Object.entries(headers)) if (v !== undefined) h.set(k, Array.isArray(v) ? v[0]! : v)
    const out = await answerModules(method, path, h, body)
    const installId = h.get(HUB_HEADERS.install)
    requests.push({
      at: new Date(now()).toISOString(),
      method,
      path,
      installId,
      body: path === MODULE_HUB_PATHS.publish ? `(${Buffer.byteLength(body)} bytes)` : body,
      signatureOk: out.status === 401 ? false : true,
      status: out.status,
      answer: 'answer' in out ? out.answer : { bytes: out.bytes.byteLength },
    })
    return out
  }

  /** The central board revokes an install: its module calls answer 403 from now on. */
  const revoke = (installId: string) => revoked.add(installId)

  return { receive, receiveModules, revoke, requests, contributions, traceBatches, versions, bundles, summaryQueue }
}

