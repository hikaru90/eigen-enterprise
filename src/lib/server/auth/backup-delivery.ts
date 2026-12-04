import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * "Send the code to my backup address" (Contribute 979cad5c): the sign-in form
 * runs Better Auth's sendVerificationOTP inside this scope, and the sender
 * (auth.ts) then mails the code to the account's verified backup address
 * instead of its main one. The code itself is the account's ordinary sign-in
 * code — same expiry, same tries, same rate limits.
 */
export const backupDeliveryScope = new AsyncLocalStorage<{ email: string }>()

/**
 * Where this sign-in code goes: `{}` = the account's own address; `{ to }` =
 * its verified backup address; null = the backup was asked for but there is
 * none (nothing is sent, and the form says the same either way — no telling
 * whether an account has a backup address).
 */
export async function signInCodeDestination(
  email: string,
  backupAddressFor: (email: string) => Promise<string | null>,
): Promise<{ to?: string } | null> {
  const scope = backupDeliveryScope.getStore()
  if (!scope || scope.email !== email.trim().toLowerCase()) return {}
  const to = await backupAddressFor(email)
  return to ? { to } : null
}
