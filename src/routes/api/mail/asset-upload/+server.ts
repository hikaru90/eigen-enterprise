import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import { isUserAdmin } from '$lib/server/auth/user-role'
import { errorReport } from '$lib/server/errors/report'
import { mailDesign } from '../../../../lib/core-modules/email/platform/design/live'
import { MailDesignError } from '../../../../lib/core-modules/email/platform/design/service'

/**
 * POST /api/mail/asset-upload — the builder's and Marketing mail › Design's upload (drop or pick a
 * file): multipart `file`, `kind` (image | logo | font), optional `name`. The owner and admins
 * only; the same service call as email.asset_upload. Answers the asset (its path for an image
 * slot, its public URL).
 */
export const POST: RequestHandler = async ({ locals, request }) => {
  const user = locals.user
  if (!user) return json({ error: 'You must be signed in.' }, { status: 401 })
  if (!(await isUserAdmin(user.id))) return json({ error: 'Only the owner or an admin can add files to the email asset library.' }, { status: 403 })
  const form = await request.formData().catch(() => null)
  const file = form?.get('file')
  if (!form || !(file instanceof File)) return json({ error: 'Send the file as multipart field “file”.' }, { status: 400 })
  try {
    const asset = await mailDesign().uploadAsset(
      {
        kind: String(form.get('kind') ?? 'image'),
        name: String(form.get('name') ?? '').trim() || file.name,
        filename: file.name || 'file',
        bytes: new Uint8Array(await file.arrayBuffer()),
      },
      user.id,
    )
    return json(asset)
  } catch (err) {
    if (err instanceof MailDesignError) {
      return json(errorReport(err, { attempted: 'Adding a file to the email asset library', plain: () => err.message }), { status: 422 })
    }
    throw err
  }
}
