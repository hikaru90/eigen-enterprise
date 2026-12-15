/**
 * The one door's routes that open the chat (memory.route_input, src/lib/core-modules/memory/
 * input-route.ts). The chat turn carries its route (POST /api/chat `routedAs`): for a reminder that
 * one turn names the reminder tool (src/lib/core-modules/orchestrator/route-hint.ts), so the brain
 * does not have to search for it. Client-safe.
 */
export const CHAT_ROUTES = ['question', 'reminder'] as const
export type ChatRoute = (typeof CHAT_ROUTES)[number]

export function isChatRoute(value: unknown): value is ChatRoute {
  return typeof value === 'string' && (CHAT_ROUTES as readonly string[]).includes(value)
}
