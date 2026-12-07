import type { Actions, PageServerLoad } from './$types'
import { fail } from '@sveltejs/kit'
import { requireCapability } from '$lib/server/auth/require-capability'
import { EeClient, SubstrateError, SubstrateUnavailableError, type VolumeInfo } from '$lib/server/ee/client'
import { errorReport } from '$lib/server/errors/report'

/**
 * Settings → Encryption (owner only, plan/phase-server-encryption.md): moves this server's data onto
 * an encrypted volume whose key is kept in eCloud. ee does it (ee/src/volume); this page connects the
 * server, shows the recovery code once and starts the move. The agent and the CLI read the same
 * through kernel.encryption_status; the codes never pass through a tool, the CLI has `ee volume`.
 */
export type EncryptionPageData = ({ onBox: true } & VolumeInfo) | { onBox: false }

export const _encryptionDeps = { client: (): EeClient => new EeClient() }

export async function _requireOwner(locals: App.Locals): Promise<string> {
  const { user } = await requireCapability(locals, 'backups.manage', 'Only the owner can encrypt this server.')
  return `human:${user.id}`
}

export const load: PageServerLoad = async ({ locals }): Promise<{ encryption: EncryptionPageData }> => {
  await _requireOwner(locals)
  try {
    return { encryption: { onBox: true, ...(await _encryptionDeps.client().volume()) } }
  } catch (err) {
    if (err instanceof SubstrateUnavailableError) return { encryption: { onBox: false } }
    throw err
  }
}

/** Never the form's input in a report: it is a code. */
function refused(action: string, err: unknown) {
  const down = err instanceof SubstrateUnavailableError
  if (!down && !(err instanceof SubstrateError)) throw err
  return fail(down ? 503 : err.status >= 500 ? 502 : err.status, {
    action,
    ...errorReport(err, {
      attempted: `Setting up encryption (Settings → Encryption, ?/${action})`,
      plain: (e) => (e as Error).message,
      nextSteps: ['Run `ee volume status` on the server and read the ee journal (`journalctl -u ee`).'],
    }),
  })
}

const field = async (request: Request, name: string) => ((await request.formData()).get(name) ?? '').toString().trim()

export const actions: Actions = {
  connect: async ({ locals, request }) => {
    const author = await _requireOwner(locals)
    try {
      await _encryptionDeps.client().connectVolume({ code: await field(request, 'code'), author })
      return { action: 'connect', ok: true as const }
    } catch (err) {
      return refused('connect', err)
    }
  },
  recovery: async ({ locals }) => {
    const author = await _requireOwner(locals)
    try {
      return { action: 'recovery', ok: true as const, ...(await _encryptionDeps.client().volumeRecoveryCode({ author })) }
    } catch (err) {
      return refused('recovery', err)
    }
  },
  encrypt: async ({ locals, request }) => {
    const author = await _requireOwner(locals)
    try {
      return { action: 'encrypt', ok: true as const, job: (await _encryptionDeps.client().encryptVolume({ recoveryCode: await field(request, 'recoveryCode'), author })).job }
    } catch (err) {
      return refused('encrypt', err)
    }
  },
}
