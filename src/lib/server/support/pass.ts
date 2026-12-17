import { z } from 'zod'

/**
 * The help bubble's pass (plan/phase-support-channels.md): ee sets `EE_SUPPORT_PASS` from the fleet's
 * desired state (ee/src/fleet/protocol.ts supportPassV1, kept equal by pass.spec.ts) on hosted boxes.
 * A self-hosted install never has one and never shows the bubble. The pass is Cloud's signed
 * statement; os only carries it to the support chat, which verifies it.
 */
export const supportPassSchema = z
  .object({
    pass: z.string().regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/).max(8192),
    chatOrigin: z
      .url()
      .refine((u) => new URL(u).protocol === 'https:' && new URL(u).origin === u, { message: 'must be an https origin' }),
    siteId: z.string().min(1).max(100),
  })
  .strict()
export type SupportPass = z.infer<typeof supportPassSchema>

/** EE_SUPPORT_PASS → the pass; unset = null (no bubble). Anything else throws: a broken pass is never silently dropped. */
export function supportPassFromEnv(env: Record<string, string | undefined>): SupportPass | null {
  const raw = env.EE_SUPPORT_PASS?.trim()
  if (!raw) return null
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    throw new Error('EE_SUPPORT_PASS is not JSON (ee sets it from the hosting’s desired state).')
  }
  const parsed = supportPassSchema.safeParse(json)
  if (!parsed.success) throw new Error(`EE_SUPPORT_PASS is not a support pass: ${parsed.error.message}`)
  return parsed.data
}

/** What the nucleus layout hands the bubble: the pass plus the signed-in person (as stated, unsigned). */
export type SupportBubble = SupportPass & { widgetSrc: string; name: string; email: string }

export function supportBubble(pass: SupportPass | null, person: { name: string; email: string }): SupportBubble | null {
  if (!pass) return null
  return { ...pass, widgetSrc: `${pass.chatOrigin}/pub/support/static/widget.js`, name: person.name, email: person.email }
}
