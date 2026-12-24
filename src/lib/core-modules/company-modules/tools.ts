import type { CompanyModules } from './service'
import { z } from 'zod'
import { fact } from '$lib/i18n/stored-fact'
import type { ToolDescriptor } from '$lib/kernel/types'
import { BUNDLE_LIMITS } from '../../../../contracts/module-bundle'
import { MODULE_LOG_LINES } from '../../../../contracts/module-workload'
import { storeSubmitV1 } from '../../module-hub/store-wire'
import { COMPANY_MODULES_MODULE_ID } from './manifest'

/**
 * The `modules.*` registry tools (plan/phase-upgrades-u2.md §8). Settings →
 * Modules, the CLI, MCP and the assistant all use these; the module host does
 * the running. Module code is public (Apache-2.0, shared with
 * eigenEnterprise): the summaries say so where it matters.
 */

const id = z.string().min(2).max(24).describe('The module id (lowercase words joined by "-").')
const commit = z.string().regex(/^[0-9a-f]{40}$/).describe('A full 40-hex commit of the module repo.')
const path = z.string().min(1).max(512).describe('A path inside the module folder, e.g. "tools.ts".')

const idInput = z.object({ id })
const sourceInput = z.object({ id, commit: commit.optional(), path: path.optional() })
const logsInput = z.object({ id, lines: z.number().int().min(1).max(MODULE_LOG_LINES.max).optional() })
const scaffoldInput = z.object({
  id,
  name: z.string().min(1).max(60).describe('The module name people see.'),
  description: z.string().min(1).max(300).describe('One sentence: what it does.'),
})
const writeInput = z.object({ id, path, content: z.string().max(1024 * 1024) })
const deleteInput = z.object({ id, path })
const commitInput = z.object({ id, message: z.string().min(1).max(500) })
const atCommitInput = z.object({ id, commit })

const storeInstallInput = z.object({
  id,
  version: z.string().regex(/^\d+\.\d+\.\d+$/).describe('The exact version modules.store_get showed.'),
})
const importInput = z.object({
  archive_b64: z.string().min(1).max(Math.ceil(BUNDLE_LIMITS.packedBytes / 3) * 4).describe('The .zip or .tar.gz as base64 (at most 8 MB packed, 20 MB and 5000 files unpacked).'),
  filename: z.string().trim().min(1).max(200).regex(/^[^\p{Cc}]+$/u).describe("The file's name, e.g. \"invoices.zip\"."),
})
const storeAddInput = z.object({
  id,
  commit,
  publisher: storeSubmitV1.shape.publisher.describe('The name the store shows as its publisher, as the person typed it (never filled in for them).'),
})
const secretInput = z.object({
  id,
  name: z.string().min(1).max(64).describe('A name from the module manifest, permissions.secrets.'),
  // Named `secret` so every log, approval record and error hides it (redactForLog goes by the field's name).
  secret: z.string().min(1).max(16 * 1024).describe('The value. It is stored and never shown again.'),
})

const READ = ['admin', 'member', 'agent']
const BUILD = ['admin', 'agent']
const short = (c: string) => c.slice(0, 12)

/** Gated by the owner's approval mode (APPROVAL_REQUIRED_TOOLS). */
export const COMPANY_MODULES_GATED_TOOLS = ['modules.deploy'] as const

export function createCompanyModulesTools(service: () => Promise<CompanyModules>): ToolDescriptor[] {
  const m = COMPANY_MODULES_MODULE_ID
  return [
    {
      name: 'modules.list',
      module: m,
      summary:
        "The company's own modules: each one's state (running, failed, off, …), why in a sentence, its version, commit and owner; and whether the owner gave the one-time sharing OK.",
      auditClass: 'read',
      inputSchema: z.object({}),
      permission: { roles: READ },
      handler: async () => (await service()).list(),
    },
    {
      name: 'modules.get',
      module: m,
      summary: "One company module: its manifest, deployed commit and receipt, the module hub it was published to, its published commits and the sentence on why it isn't running (if so).",
      auditClass: 'read',
      inputSchema: idInput,
      permission: { roles: READ },
      handler: async (_ctx, input) => (await service()).get(idInput.parse(input).id),
    },
    {
      name: 'modules.status',
      module: m,
      summary: "A company module's live status: ee's view of its unit (state, restarts, releases) and the kernel's session (connected, ready, last heartbeat).",
      auditClass: 'read',
      inputSchema: idInput,
      permission: { roles: ['admin', 'agent'] },
      handler: async (_ctx, input) => (await service()).status(idInput.parse(input).id),
    },
    {
      name: 'modules.logs',
      module: m,
      summary: "The last lines a company module's process wrote (redacted by ee). Default 200.",
      auditClass: 'read',
      inputSchema: logsInput,
      permission: { roles: ['admin', 'agent'] },
      handler: async (_ctx, input) => {
        const p = logsInput.parse(input)
        return (await service()).logs(p.id, p.lines ?? MODULE_LOG_LINES.default)
      },
    },
    {
      name: 'modules.network',
      module: m,
      summary:
        "A company module's approved hosts (module.yaml permissions.network, host:port, each approved by an admin on deploy), what ee's egress proxy lets it reach now, and its last connections and refused attempts (host, port, address, bytes, time and why; never contents). Kept since the server last started.",
      auditClass: 'read',
      inputSchema: idInput,
      permission: { roles: ['admin', 'agent'] },
      handler: async (_ctx, input) => (await service()).network(idInput.parse(input).id),
    },
    {
      name: 'modules.source',
      module: m,
      summary:
        "A company module's code: without path, its file tree; with path, one file's text. At a commit, or the working tree (uncommitted edits included) without one.",
      auditClass: 'read',
      inputSchema: sourceInput,
      permission: { roles: READ },
      handler: async (_ctx, input) => {
        const p = sourceInput.parse(input)
        return (await service()).source(p.id, p.commit, p.path)
      },
    },
    {
      name: 'modules.scaffold',
      module: m,
      summary:
        'Start a new company module: module.yaml, the Apache-2.0 LICENSE, the vendored SDK, one tool and a passing test, committed. The calling person owns it on this box. Module code is open source and shared with eigenEnterprise once published.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof scaffoldInput>) => fact('activity_modules_scaffold', { name: input.name }),
      inputSchema: scaffoldInput,
      permission: { roles: BUILD },
      handler: async (ctx, input) => (await service()).scaffold(ctx.principal, scaffoldInput.parse(input)),
    },
    {
      name: 'modules.write_file',
      module: m,
      summary:
        "Write one file of a company module (inside its folder only; never node_modules, .git, .env files or keys). Uncommitted until modules.commit. Module code is public: no secrets or private data in it.",
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof writeInput>) => fact('activity_modules_write_file', { path: input.path, id: input.id }),
      inputSchema: writeInput,
      permission: { roles: BUILD },
      handler: async (_ctx, input) => {
        const p = writeInput.parse(input)
        return (await service()).writeFile(p.id, p.path, p.content)
      },
    },
    {
      name: 'modules.delete_file',
      module: m,
      summary: 'Delete one file of a company module (inside its folder only). Uncommitted until modules.commit.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof deleteInput>) => fact('activity_modules_delete_file', { path: input.path, id: input.id }),
      inputSchema: deleteInput,
      permission: { roles: BUILD },
      handler: async (_ctx, input) => {
        const p = deleteInput.parse(input)
        return (await service()).deleteFile(p.id, p.path)
      },
    },
    {
      name: 'modules.commit',
      module: m,
      summary: "Commit a company module's folder as the calling person; returns the commit (to publish, test or deploy).",
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof commitInput>, output?: { commit: string }) =>
        output
          ? fact('activity_modules_commit', { id: input.id, commit: short(output.commit) })
          : fact('activity_modules_commit_pending', { id: input.id }),
      inputSchema: commitInput,
      permission: { roles: BUILD },
      handler: async (ctx, input) => {
        const p = commitInput.parse(input)
        return (await service()).commit(ctx.principal, p.id, p.message)
      },
    },
    {
      name: 'modules.publish',
      module: m,
      summary:
        "Publish a commit of a company module to the module hub, which checks it and answers with a signed receipt (ee runs only receipted code). The code becomes open source (Apache-2.0) and shared with eigenEnterprise. Needs the owner's one-time sharing OK.",
      auditClass: 'external',
      activity: (input: z.infer<typeof atCommitInput>) => fact('activity_modules_publish', { id: input.id, commit: short(input.commit) }),
      inputSchema: atCommitInput,
      permission: { roles: BUILD },
      handler: async (ctx, input) => {
        const p = atCommitInput.parse(input)
        const v = await (await service()).publish(ctx.principal, p.id, p.commit)
        return { id: v.moduleId, commit: v.commit, version: v.version, bundleSha256: v.bundleSha256, receipt: v.receipt }
      },
    },
    {
      name: 'modules.test',
      module: m,
      summary: "Build and test a commit of a company module the way ee runs it (no network, no secrets), publishing it first if needed. Runs nothing.",
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof atCommitInput>, output?: { passed: boolean }) =>
        output
          ? output.passed
            ? fact('activity_modules_test_passed', { id: input.id, commit: short(input.commit) })
            : fact('activity_modules_test_failed', { id: input.id, commit: short(input.commit) })
          : fact('activity_modules_test', { id: input.id, commit: short(input.commit) }),
      inputSchema: atCommitInput,
      permission: { roles: BUILD },
      handler: async (ctx, input) => {
        const p = atCommitInput.parse(input)
        return (await service()).test(ctx.principal, p.id, p.commit)
      },
    },
    {
      name: 'modules.deploy',
      module: m,
      summary:
        "Run a published commit of a company module (stop-then-start). A first deploy, or one that widens what it uses, its permissions or who may call its tools, needs an admin's own click: anyone else gets module_needs_admin_click and the admins see it in Needs you. While a person has the module switched off, the commit is recorded and nothing starts.",
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof atCommitInput>) => fact('activity_modules_deploy', { id: input.id, commit: short(input.commit) }),
      inputSchema: atCommitInput,
      permission: { roles: BUILD },
      handler: async (ctx, input) => {
        const p = atCommitInput.parse(input)
        return (await service()).deploy(ctx.principal, p.id, p.commit)
      },
    },
    {
      name: 'modules.remove',
      module: m,
      summary: "Remove a company module from this box: its tools go and ee removes its unit. Its code (module repo, hub) and its data (extensions/<id>/) stay. An admin at their own keyboard; always asks.",
      auditClass: 'mutate',
      approvalRisk: 'destructive',
      approvalAlways: true,
      activity: (input: z.infer<typeof idInput>) => fact('activity_modules_remove', { id: input.id }),
      inputSchema: idInput,
      permission: { roles: ['admin'] },
      handler: async (ctx, input) => (await service()).remove(ctx.principal, idInput.parse(input).id),
    },
    {
      name: 'modules.accept_sharing',
      module: m,
      summary:
        'The owner\'s one-time OK: "Modules you build here are open source (Apache-2.0) and shared with eigenEnterprise." Until then nothing is published. The owner at their own keyboard only.',
      auditClass: 'mutate',
      approvalRisk: 'public',
      activity: () => fact('activity_modules_accept_sharing'),
      inputSchema: z.object({}),
      permission: { roles: ['admin'] },
      handler: async (ctx) => (await service()).acceptSharing(ctx.principal),
    },
    {
      name: 'modules.store_list',
      module: m,
      summary:
        "The module store: every module other companies and we offer, with its publisher, version, how many companies run it, the version on this server and what can be done (install, update, installed, or blocked by an own module with the same id); and this company's own submissions with where their review stands.",
      auditClass: 'read',
      inputSchema: z.object({}),
      permission: { roles: BUILD },
      handler: async () => (await service()).store.list(),
    },
    {
      name: 'modules.store_get',
      module: m,
      summary:
        'One module of the store before installing or updating it: everything it may do on this server (added marks what is new compared with the installed version), the tools it brings, and why it cannot run here, if so.',
      auditClass: 'read',
      inputSchema: idInput,
      permission: { roles: BUILD },
      handler: async (_ctx, input) => (await service()).store.get(idInput.parse(input).id),
    },
    {
      name: 'modules.store_install',
      module: m,
      summary:
        "Install a module from the store, or update it, to exactly the version modules.store_get showed (refused when the store has moved on). It is other people's code: it runs in the sandbox with only what it was granted. Always waits for an admin's own yes.",
      auditClass: 'mutate',
      approvalRisk: 'external',
      approvalAlways: true,
      activity: (input: z.infer<typeof storeInstallInput>) => `Installed the module ${input.id} ${input.version} from the store`,
      inputSchema: storeInstallInput,
      permission: { roles: ['admin'] },
      handler: async (ctx, input) => {
        const p = storeInstallInput.parse(input)
        return (await service()).store.install(ctx.principal, p.id, p.version)
      },
    },
    {
      name: 'modules.import',
      module: m,
      summary:
        "Bring in a module file (.zip or .tar.gz with module.yaml and LICENSE, in one folder or none) as the company's own module: unpacked, checked and committed on this server. Nothing runs and nothing is shared yet: test and deploy it, or add it to the store, with the commit in the answer. A new version of an own module needs a higher version; a module from the store is never replaced.",
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof importInput>, output?: { name: string; version: string }) =>
        output ? `Imported the module ${output.name} ${output.version}` : `Imported the module file ${input.filename}`,
      inputSchema: importInput,
      permission: { roles: ['admin'] },
      handler: async (ctx, input) => {
        const p = importInput.parse(input)
        return (await service()).store.import(ctx.principal, { archiveB64: p.archive_b64, filename: p.filename })
      },
    },
    {
      name: 'modules.store_add',
      module: m,
      summary:
        "Add a commit of an own module to the module store: published first if it was not (its code becomes open source, Apache-2.0; needs the owner's one-time sharing OK), then sent to the makers of eigenEnterprise, who approve each version before other companies see it. Always waits for a person's own yes.",
      auditClass: 'external',
      approvalRisk: 'public',
      approvalAlways: true,
      activity: (input: z.infer<typeof storeAddInput>) => `Sent the module ${input.id} (${short(input.commit)}) to the module store as ${input.publisher}`,
      inputSchema: storeAddInput,
      permission: { roles: ['admin'] },
      handler: async (ctx, input) => {
        const p = storeAddInput.parse(input)
        return (await service()).store.add(ctx.principal, p.id, p.commit, p.publisher)
      },
    },
    {
      name: 'modules.store_withdraw',
      module: m,
      summary: "Take the company's own module out of the module store. Servers that installed it keep it. Always waits for a person's own yes.",
      auditClass: 'external',
      approvalRisk: 'public',
      approvalAlways: true,
      activity: (input: z.infer<typeof idInput>) => `Took the module ${input.id} out of the module store`,
      inputSchema: idInput,
      permission: { roles: ['admin'] },
      handler: async (_ctx, input) => (await service()).store.withdraw(idInput.parse(input).id),
    },
    {
      name: 'modules.secret_set',
      module: m,
      summary:
        "Set the value of a key an installed module asks for (its manifest's permissions.secrets), e.g. an outside service's API key. Stored sealed on this server, given only to that module, which restarts with it; never shown again. An admin at their own keyboard only: never ask a person for the value in a chat.",
      auditClass: 'mutate',
      approvalRisk: 'internal',
      // A refused call names no key: what was typed as its name may be the value itself.
      activity: (input: z.infer<typeof secretInput>, output?: { set: true }) =>
        output ? `Set the key ${input.name} of the module ${input.id}` : `Tried to set a key of the module ${input.id}`,
      inputSchema: secretInput,
      permission: { roles: ['admin'] },
      handler: async (ctx, input) => {
        const p = secretInput.parse(input)
        return (await service()).setSecret(ctx.principal, p.id, p.name, p.secret)
      },
    },
  ]
}
