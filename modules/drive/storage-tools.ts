import { z } from 'zod'
import { KernelError } from '$lib/kernel/errors'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'
import { roleCan } from '$lib/server/auth/capabilities'
import type { MemberRole } from '$lib/server/auth/roles'
import { requireHuman } from '$lib/server/ee/human'
import type { DriveStorageAdmin } from '$lib/server/drive-files/live-storage'
import { parseS3Settings, s3SettingsInput } from '$lib/server/drive-files/storage-config'
import { DRIVE_MODULE_ID } from './manifest'

export { DRIVE_STORAGE_TOOL_NAMES, DRIVE_STORAGE_WRITE_TOOLS } from './manifest'

/**
 * Where Drive keeps its bytes (round 5 W5, plan/phase-drive-storage.md): the
 * server's disk (the default) or an S3-compatible bucket. Owner and admins
 * only. Saving S3 and starting the copy are a person's own act, never the
 * agent's (D11: they change where the company's files live, and the secret is
 * typed by a person); reads and the status are open to owner and admins.
 * Settings → Drive storage is a client of these tools.
 */

const WHERE = 'Settings → Drive storage'
const emptyInput = z.object({}).strict()
const testInput = s3SettingsInput.partial().strict()

export type DriveStorageToolDeps = {
  admin: () => DriveStorageAdmin | Promise<DriveStorageAdmin>
  roleOf: (userId: string) => Promise<MemberRole | null>
}

export function createDriveStorageTools(deps: DriveStorageToolDeps): ToolDescriptor[] {
  const requireAdmin = async (ctx: ToolContext) => {
    if (ctx.principal.kind !== 'human' || !roleCan(await deps.roleOf(ctx.principal.id), 'company.manage'))
      throw new KernelError('permission_denied', 'Only the owner or an admin can see or change where Drive keeps its files.')
  }
  const requireAdminHuman = async (ctx: ToolContext, tool: string) => {
    const author = requireHuman(ctx, tool, WHERE)
    await requireAdmin(ctx)
    return author
  }
  return [
    {
      name: 'drive.storage_get',
      module: DRIVE_MODULE_ID,
      summary:
        'Where Drive keeps its files: `local` (this server’s disk, the default) or `s3` (an S3-compatible bucket: bucket, region, endpoint, prefix, access key id; never the secret), and the copy job’s progress. Owner and admins.',
      auditClass: 'read',
      permission: { roles: ['admin'] },
      inputSchema: emptyInput,
      handler: async (ctx, input) => {
        emptyInput.parse(input)
        await requireAdmin(ctx)
        return (await deps.admin()).get()
      },
    },
    {
      name: 'drive.storage_test',
      module: DRIVE_MODULE_ID,
      summary:
        'Test an S3 bucket for Drive: writes, reads back and deletes one small object. With no input it tests the saved settings; with bucket, region, access_key_id (and secret_access_key, or none to use the saved one) it tests those without saving. Fails with the bucket’s own error. Owner or admin, a person only.',
      auditClass: 'read',
      permission: { roles: ['admin'] },
      inputSchema: testInput,
      handler: async (ctx, input) => {
        await requireAdminHuman(ctx, 'drive.storage_test')
        const i = testInput.parse(input)
        const empty = Object.keys(i).length === 0
        return (await deps.admin()).test(empty ? null : parseS3Settings(i))
      },
    },
    {
      name: 'drive.storage_set_s3',
      module: DRIVE_MODULE_ID,
      summary:
        'Store Drive’s new files in an S3-compatible bucket (AWS S3, or Hetzner, R2, MinIO via endpoint): bucket, region, optional endpoint, prefix and path_style, access_key_id, secret_access_key (omit to keep the saved one). Tests the bucket first and saves nothing if the test fails. Files are stored already encrypted, under opaque names. Existing files stay readable; drive.storage_migrate_start copies them over. Owner or admin, a person only.',
      auditClass: 'mutate',
      approvalRisk: 'external',
      permission: { roles: ['admin'] },
      activity: (i: { bucket?: string; region?: string; endpoint?: string | null }) =>
        `Set Drive storage to the S3 bucket ${i.bucket ?? '?'} (${i.endpoint ? `${i.endpoint}, ` : ''}${i.region ?? '?'})`,
      inputSchema: s3SettingsInput,
      handler: async (ctx, input) => {
        const author = await requireAdminHuman(ctx, 'drive.storage_set_s3')
        return (await deps.admin()).setS3(parseS3Settings(input), author)
      },
    },
    {
      name: 'drive.storage_migrate_start',
      module: DRIVE_MODULE_ID,
      summary:
        'Copy Drive’s files from this server’s disk into the saved S3 bucket, in the background. Idempotent and resumable: files already in the bucket are skipped, so starting again after a failure copies the rest. Nothing is removed from disk. Read progress with drive.storage_migrate_status. Owner or admin, a person only.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      permission: { roles: ['admin'] },
      activity: () => 'Started copying Drive files to the S3 bucket',
      inputSchema: emptyInput,
      handler: async (ctx, input) => {
        emptyInput.parse(input)
        await requireAdminHuman(ctx, 'drive.storage_migrate_start')
        return (await deps.admin()).startCopy()
      },
    },
    {
      name: 'drive.storage_migrate_status',
      module: DRIVE_MODULE_ID,
      summary:
        'Progress of copying Drive’s files to S3: state (idle, running, done, failed), total, copied, skipped (already there), failed, the error, start and end. Owner and admins.',
      auditClass: 'read',
      permission: { roles: ['admin'] },
      inputSchema: emptyInput,
      handler: async (ctx, input) => {
        emptyInput.parse(input)
        await requireAdmin(ctx)
        return (await (await deps.admin()).get()).copy
      },
    },
  ]
}
