import type { Actions, PageServerLoad } from './$types'
import { error, fail, redirect } from '@sveltejs/kit'
import { KernelError } from '$lib/kernel/errors'
import { roleCan } from '$lib/server/auth/capabilities'
import { getUserRole } from '$lib/server/auth/user-role'
import { personRun } from '$lib/server/org/person-run'
import { isPlanRefusal } from '$lib/server/plan/gate'
import type { ArchiveDocumentDetail, ArchiveHistory } from '$lib/server/archive/service'
import { ARCHIVED_CLASSES, DOC_TYPES, type ArchiveMetadata } from '$lib/server/archive/types'
import { lawByClass, type LawAnswer } from '$lib/ledger/archive-types'

/**
 * One archived document (Business ledger › Archive): its file, current metadata, renditions, links,
 * the holds covering it and its full history (metadata versions and chain events). Correcting and
 * voiding are the owner's and admins' (ledger.manage), through archive.amend / archive.void as the
 * signed-in person; the archive itself refuses what the law forbids (a shorter period) and says why.
 */

export const load: PageServerLoad = async (event) => {
  await event.parent()
  const user = event.locals.user
  if (!user) throw redirect(302, '/login')
  const id = event.params.id
  const manage = roleCan(await getUserRole(user.id), 'ledger.manage')
  try {
    const [detail, history, law] = await Promise.all([
      personRun<ArchiveDocumentDetail>(user, 'archive.get', { id }),
      personRun<ArchiveHistory>(user, 'archive.history', { id }),
      personRun<LawAnswer>(user, 'archive.law', {}).then(lawByClass),
    ])
    return { manage, detail, history, law, docTypes: DOC_TYPES, classes: ARCHIVED_CLASSES }
  } catch (err) {
    if (err instanceof KernelError && err.code === 'permission_denied') error(403, err.message)
    throw err
  }
}

const text = (f: FormData, k: string) => {
  const v = f.get(k)
  return typeof v === 'string' ? v.trim() : ''
}

function failed(action: string, err: unknown) {
  if (isPlanRefusal(err)) return fail(402, { action, kind: 'plan' as const, error: err.message })
  if (err instanceof KernelError && err.code === 'permission_denied') return fail(403, { action, kind: 'denied' as const, error: err.message })
  // The archive's own refusals (a shorter period, a voided document) are its words to the person.
  if (err instanceof Error) return fail(400, { action, kind: 'error' as const, error: err.message })
  throw err
}

export const actions: Actions = {
  amend: async ({ request, locals, params }) => {
    if (!locals.user) throw redirect(302, '/login')
    const form = await request.formData()
    const reason = text(form, 'reason')
    if (!reason) return fail(400, { action: 'amend', kind: 'error' as const, error: 'missing_reason' })
    const docType = text(form, 'docType')
    if (!(DOC_TYPES as readonly string[]).includes(docType)) return fail(400, { action: 'amend', kind: 'error' as const, error: 'missing_class' })
    const retentionClass = text(form, 'retentionClass')
    const counterparty = text(form, 'counterparty')
    const documentDate = text(form, 'documentDate')
    const number = text(form, 'number')
    // The fields this form does not show (amounts, tags, note …) stay as they are: start from the current version.
    let current: ArchiveMetadata
    try {
      current = (await personRun<ArchiveDocumentDetail>(locals.user, 'archive.get', { id: params.id })).metadata
    } catch (err) {
      return failed('amend', err)
    }
    const rest: ArchiveMetadata = { ...current }
    delete rest.counterparty
    delete rest.documentDate
    delete rest.number
    const was = current.counterparty
    const metadata: ArchiveMetadata = {
      ...rest,
      docType: docType as ArchiveMetadata['docType'],
      ...(counterparty ? { counterparty: { ...(was ?? {}), name: counterparty } } : {}),
      ...(documentDate ? { documentDate } : {}),
      ...(number ? { number } : {}),
    }
    try {
      await personRun(locals.user, 'archive.amend', {
        id: params.id,
        metadata,
        ...((ARCHIVED_CLASSES as readonly string[]).includes(retentionClass) ? { retentionClass } : {}),
        reason,
      })
      return { action: 'amend' }
    } catch (err) {
      return failed('amend', err)
    }
  },
  void: async ({ request, locals, params }) => {
    if (!locals.user) throw redirect(302, '/login')
    const form = await request.formData()
    const reason = text(form, 'reason')
    if (!reason) return fail(400, { action: 'void', kind: 'error' as const, error: 'missing_reason' })
    try {
      await personRun(locals.user, 'archive.void', { id: params.id, reason })
      return { action: 'void' }
    } catch (err) {
      return failed('void', err)
    }
  },
}
