import type { WebsiteStore } from './store'
import { z } from 'zod'
import { auditOf, type OfficialModuleContext } from 'eigen-sdk/official'

/**
 * Contact capture: validate a public form submission, persist it, and emit a
 * kernel event. Event payloads carry identifiers only — never the submitter's
 * name, email, or message content.
 */

export const contactInputSchema = z.object({
  name: z.string().trim().max(200).optional(),
  email: z.email(),
  message: z.string().trim().max(5000).optional(),
})

export type ContactCaptureDeps = {
  store: Pick<WebsiteStore, 'createContact'>
  /** Emits one kernel event (stamped with the website's source; liveContactEmit: ctx.events / ctx.audit). */
  emit: ContactEmit
  /** Optional principal attribution (who processed the submission). */
  principalId?: string
}

export type ContactEmit = (event: { type: string; principalId?: string; payload: Record<string, unknown> }) => Promise<void>

/** The module's events: with a principal through ctx.audit, without one through ctx.events. */
export function liveContactEmit(ctx: OfficialModuleContext): ContactEmit {
  return ({ type, principalId, payload }) =>
    principalId === undefined ? ctx.events.emit(type, payload) : auditOf(ctx).emit({ type, principalId, payload })
}

export type ContactCaptureResult = {
  id: string
}

function absentWhenBlank(value: string | undefined): string | undefined {
  return value === undefined || value.length === 0 ? undefined : value
}

/**
 * Pure contact-submit handler: zod validation (throws loud), store persist,
 * one `website.contact.captured` event. HTTP concerns live in the caller.
 */
export async function handleContactSubmit(
  rawInput: unknown,
  deps: ContactCaptureDeps,
): Promise<ContactCaptureResult> {
  const input = contactInputSchema.parse(rawInput)

  const contact = await deps.store.createContact({
    name: absentWhenBlank(input.name),
    email: input.email,
    message: absentWhenBlank(input.message),
  })

  await deps.emit({
    type: 'website.contact.captured',
    ...(deps.principalId === undefined ? {} : { principalId: deps.principalId }),
    payload: { contactId: contact.id },
  })

  return { id: contact.id }
}
