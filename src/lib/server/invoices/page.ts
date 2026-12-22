import { error, fail, redirect } from '@sveltejs/kit'
import type { Outcome } from '$lib/components/invoices/outcome'
import { KernelError } from '$lib/kernel/errors'
import { roleCan } from '$lib/server/auth/capabilities'
import { getUserRole } from '$lib/server/auth/user-role'
import { isPlanRefusal } from '$lib/server/plan/gate'

/** Shared by the Invoices pages: who may be here, and a tool's refusal in a form the page can word. */
export async function invoiceManager(locals: App.Locals): Promise<NonNullable<App.Locals['user']>> {
  if (!locals.user) throw redirect(302, '/login')
  if (!roleCan(await getUserRole(locals.user.id), 'ledger.manage')) error(403, 'Only the owner and admins handle invoices.')
  return locals.user
}

const KINDS: Record<string, Outcome['kind']> = { blocked: 'blocked', changed: 'changed', has_payments: 'has_payments' }

export function refusal(action: string, err: unknown) {
  if (isPlanRefusal(err)) return fail(402, { action, kind: 'plan' as const })
  if (!(err instanceof KernelError)) throw err
  if (err.code === 'permission_denied') return fail(403, { action, kind: 'denied' as const })
  const d = err.details as { invoice?: string; eInvoice?: string } | undefined
  if (d?.eInvoice === 'unprintable_character' || d?.eInvoice === 'illegal_character') return fail(400, { action, kind: 'unprintable' as const })
  if (d?.invoice && KINDS[d.invoice]) return fail(409, { action, kind: KINDS[d.invoice] })
  // The input did not have the shape of an invoice: an empty or malformed field.
  if (err.code === 'invalid_input' && !d?.invoice) return fail(400, { action, kind: 'incomplete' as const })
  return fail(400, { action, kind: 'error' as const, error: err.message })
}

export const formText = (f: FormData, k: string) => {
  const v = f.get(k)
  return typeof v === 'string' ? v.trim() : ''
}

/** The invoice the editor posts as JSON; its shape is checked by the tool. */
export function postedInvoice(f: FormData): unknown {
  try {
    return JSON.parse(formText(f, 'invoice'))
  } catch {
    throw new KernelError('invalid_input', 'The posted invoice is not JSON.')
  }
}
