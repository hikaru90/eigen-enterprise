import type { Actions, PageServerLoad } from './$types'
import { fail } from '@sveltejs/kit'
import { ZodError } from 'zod'
import { requireCapability } from '$lib/server/auth/require-capability'
import { errorReport } from '$lib/server/errors/report'
import { liveDriveStorageAdmin, type DriveStorageAdmin } from '$lib/server/drive-files/live-storage'
import { parseS3Settings } from '$lib/server/drive-files/storage-config'

/**
 * Settings → Drive storage (owner and admins; plan/phase-drive-storage.md):
 * where Drive keeps its files — this server's disk (the default) or an
 * S3-compatible bucket — and the copy of the existing files. A client of the
 * drive.storage_* registry tools: the same admin service, the same checks
 * (the person clicking is the human the tools require).
 */

export const _driveStorageDeps = {
  admin: (): DriveStorageAdmin => liveDriveStorageAdmin(),
}

const guard = (locals: App.Locals) =>
  requireCapability(locals, 'company.manage', 'Only the owner or an admin can change where Drive keeps its files.')

export const load: PageServerLoad = async ({ locals }) => {
  await guard(locals)
  return { storage: await _driveStorageDeps.admin().get() }
}

type Action = 'test' | 'save' | 'copy'
const TOOLS: Record<Action, string> = {
  test: 'drive.storage_test',
  save: 'drive.storage_set_s3',
  copy: 'drive.storage_migrate_start',
}

/** The typed settings as the tool takes them (blank secret: keep the saved one). The secret never goes back to the page. */
function settingsInput(form: FormData) {
  const str = (k: string) => (form.get(k) ?? '').toString().trim()
  return {
    bucket: str('bucket'),
    region: str('region'),
    endpoint: str('endpoint'),
    prefix: str('prefix'),
    path_style: form.get('path_style') === 'on',
    access_key_id: str('access_key_id'),
    secret_access_key: (form.get('secret_access_key') ?? '').toString(),
  }
}

async function act(action: Action, run: () => Promise<Record<string, unknown>>, input?: Record<string, unknown>) {
  try {
    return { action, ok: true as const, ...(await run()) }
  } catch (err) {
    const status = err instanceof ZodError ? 400 : 502
    return fail(status, {
      action,
      ...errorReport(err, {
        attempted: `Settings → Drive storage (${TOOLS[action]})`,
        tool: TOOLS[action],
        ...(input ? { input } : {}),
        plain: (e) => (e instanceof ZodError ? e.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') : (e as Error).message),
        nextSteps: ['Check the bucket name, region, endpoint and keys, and that the key may put, get and delete objects in the bucket.'],
      }),
    })
  }
}

export const actions: Actions = {
  test: async ({ locals, request }) => {
    await guard(locals)
    const input = settingsInput(await request.formData())
    return act('test', async () => ({ result: await _driveStorageDeps.admin().test(parseS3Settings(input)) }), input)
  },
  save: async ({ locals, request }) => {
    const { user } = await guard(locals)
    const input = settingsInput(await request.formData())
    return act('save', async () => ({ storage: await _driveStorageDeps.admin().setS3(parseS3Settings(input), `human:${user.id}`) }), input)
  },
  copy: async ({ locals }) => {
    await guard(locals)
    return act('copy', async () => ({ storage: await _driveStorageDeps.admin().startCopy() }))
  },
}
