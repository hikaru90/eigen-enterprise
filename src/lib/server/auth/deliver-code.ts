import { m } from '$lib/paraglide/messages.js'
import type { Locale } from '$lib/paraglide/runtime'

/**
 * Passwordless sign-in: delivers Better Auth's email OTP. One code both signs
 * up a new address and signs in an existing one (emailOTP "sign-in" type).
 *
 * Delivery is email only. Without a configured mailer, production refuses to
 * pretend a code was sent (fail loud) and never writes the code to a log; dev
 * prints it to the terminal and records it for the Playwright harness.
 */

export class EmailDeliveryNotConfiguredError extends Error {
  constructor() {
    super(m.auth_err_no_mail())
  }
}

export type OutgoingEmail = { to: string; subject: string; text: string; html: string }

export type DeliverDeps = {
  mailConfigured: boolean
  e2eHarness: boolean
  send: (mail: OutgoingEmail) => Promise<unknown>
  log: (line: string) => void
  record: (email: string, otp: string) => void
}

/** `locale`: the recipient's language (absent = the ambient locale). */
export function signInCodeEmail(to: string, otp: string, locale?: Locale): OutgoingEmail {
  const o = { locale }
  const expires = m.mail_code_expires({}, o)
  const text = `${m.mail_sign_in_code_is({ code: otp }, o)}\n\n${expires}`
  const html =
    `<p>${m.mail_sign_in_code_lead({}, o)}</p>` +
    `<p style="font-size:28px;letter-spacing:6px;font-family:ui-monospace,monospace"><strong>${otp}</strong></p>` +
    `<p>${expires}</p>`
  return { to, subject: m.mail_sign_in_code_subject({ code: otp }, o), text, html }
}

/** `to`: where the mail goes when not the account's own address (its verified backup address, Contribute 979cad5c). */
export async function deliverSignInCode(input: { email: string; otp: string; to?: string; locale?: Locale }, deps: DeliverDeps): Promise<void> {
  if (deps.e2eHarness) deps.record(input.email, input.otp)
  if (deps.mailConfigured) {
    await deps.send(signInCodeEmail(input.to ?? input.email, input.otp, input.locale))
    return
  }
  if (!deps.e2eHarness) throw new EmailDeliveryNotConfiguredError()
  deps.log(`[auth] DEV sign-in code for ${input.email}: ${input.otp}`)
}

/**
 * Better Auth runs `sendVerificationOTP` through runInBackgroundOrAwait, which
 * awaits but SWALLOWS errors (logs "Failed to run background task"). So the
 * sender records a failure per address and the form action checks it after the
 * call — otherwise the page would say "we sent a code" when nothing went out.
 */
const deliveryFailures = new Map<string, Error>()

export function recordDeliveryFailure(email: string, err: unknown): void {
  deliveryFailures.set(email.trim().toLowerCase(), err instanceof Error ? err : new Error(String(err)))
}

export function takeDeliveryFailure(email: string): Error | null {
  const key = email.trim().toLowerCase()
  const err = deliveryFailures.get(key) ?? null
  deliveryFailures.delete(key)
  return err
}
