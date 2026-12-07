import { z } from 'zod'

/**
 * dashboard.inbox (wish 57d4249f): "what did I miss / what needs my attention", one entry per
 * sidebar section. A section is null while its module is switched off; an empty list is "nothing
 * new". Shared by the registry tool (schema) and the dashboard (types).
 */

const item = { href: z.string(), at: z.string().nullable() }

export const inboxSchema = z.object({
  messages: z
    .object({
      unread: z.number().int(),
      conversations: z.array(
        z.object({
          ...item,
          conversationId: z.string(),
          title: z.string(),
          unread: z.number().int(),
          author: z.string().nullable(),
          text: z.string().nullable(),
        }),
      ),
    })
    .nullable(),
  coworkers: z
    .object({
      work: z.array(
        z.object({ ...item, runId: z.string(), coworkerId: z.string(), coworkerName: z.string(), trigger: z.string(), status: z.string() }),
      ),
    })
    .nullable(),
  calls: z
    .object({
      upcoming: z.array(z.object({ ...item, callId: z.string(), title: z.string(), state: z.string() })),
      recaps: z.array(z.object({ ...item, callId: z.string(), title: z.string(), recap: z.string() })),
    })
    .nullable(),
  today: z
    .object({
      date: z.string(),
      events: z.array(z.object({ ...item, key: z.string(), title: z.string(), end: z.string(), allDay: z.boolean(), ownerName: z.string() })),
    })
    .nullable(),
  email: z
    .object({
      unread: z.number().int(),
      newest: z.array(z.object({ ...item, messageId: z.string(), from: z.string(), subject: z.string() })),
    })
    .nullable(),
  drive: z
    .object({
      added: z.number().int(),
      newest: z.array(z.object({ ...item, fileId: z.string(), name: z.string() })),
    })
    .nullable(),
  /** The member's daily recap (recap.latest, wish b62eee0d): the newest one, and when the next comes. */
  recap: z
    .object({
      enabled: z.boolean(),
      timeZone: z.string().nullable(),
      latest: z.object({ day: z.string(), text: z.string(), at: z.string() }).nullable(),
      nextAt: z.string().nullable(),
    })
    .nullable(),
  /** The last security checks (security.status): open findings and when they ran; null for everyone but the owner and admins. */
  security: z
    .object({
      critical: z.number().int(),
      attention: z.number().int(),
      unknown: z.number().int(),
      checkedAt: z.string().nullable(),
      href: z.string(),
    })
    .nullable(),
})
export type Inbox = z.infer<typeof inboxSchema>
