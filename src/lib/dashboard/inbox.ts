import { z } from 'zod'

/**
 * dashboard.inbox (wish 57d4249f): "what did I miss / what needs my attention", one entry per
 * sidebar section. A section is null while its module is switched off; an empty list is "nothing
 * new". Shared by the registry tool (schema) and the dashboard (types).
 */

const item = { href: z.string(), at: z.string().nullable() }

/** The inbox sections read through module tools; each loads on its own (one failing never hides the rest). */
export const INBOX_SECTIONS = ['messages', 'coworkers', 'calls', 'today', 'email', 'drive', 'recap', 'security'] as const
export type InboxSection = (typeof INBOX_SECTIONS)[number]

/** The one error shape (`$lib/errors/agent-report` ErrorReport) as a schema: the person's sentence + the agent half. */
const agentReportSchema = z.object({
  attempted: z.string(),
  tool: z.string().optional(),
  input: z.unknown().optional().describe('The input the failed read ran with (any JSON).'),
  code: z.string().optional(),
  details: z.unknown().optional().describe('Extra facts about the failure (any JSON).'),
  cause: z.string().optional(),
  nextSteps: z.array(z.string()),
})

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
      /** Recent calls with a recap: the recap, who was in each, when it started (`at` = when it ended), and the recap's one-sentence topic (null for a recap kept before topic lines). The dashboard shows people, time and topic (owner 2026-12-21). */
      recaps: z.array(
        z.object({
          ...item,
          callId: z.string(),
          title: z.string(),
          recap: z.string(),
          startedAt: z.string(),
          people: z.array(z.object({ name: z.string(), guest: z.boolean() })),
          topic: z.string().nullable(),
        }),
      ),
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
  /**
   * Sections whose read failed: shown as an error in that section's card (the section itself is
   * null), logged on the server. A failure is visible, never an empty section.
   */
  failed: z.array(z.object({ section: z.enum(INBOX_SECTIONS), error: z.string(), agent: agentReportSchema })),
})
export type Inbox = z.infer<typeof inboxSchema>
