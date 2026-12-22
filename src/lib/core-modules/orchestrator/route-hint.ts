import type { ChatRoute } from '$lib/chat/chat-routes'
import { strictToolSchema, toolInputJsonSchema } from '$lib/kernel/openapi'
import type { ToolDescriptor } from '$lib/kernel/types'

/**
 * The one door's route, handed to the one chat turn it opened (POST /api/chat `routedAs`). Clef
 * already decided the words are a reminder (memory.route_input), so the brain need not search for
 * the tool (measured: "erinnere mich an Gewerbehaftpflicht abschließen" took 7 model steps to find
 * and run one tool). For that turn only — nothing is pinned — the input is headed by the route, the
 * reminder tool's name and input schema as `ee tool help` prints them, and one line on what to do.
 * A question needs no hint: '' (the turn is the person's words alone).
 */

export const REMINDER_TOOL = 'reminders.create'
export const TASK_TOOL = 'memory.create_task'

export function routeHintBlock(route: ChatRoute, tool: (name: string) => ToolDescriptor | undefined): string {
  if (route !== 'reminder') return ''
  const reminder = tool(REMINDER_TOOL)
  if (!reminder) throw new Error(`the one door routed this as a reminder, but ${REMINDER_TOOL} is not registered`)
  const help = {
    name: reminder.name,
    description: reminder.summary,
    inputSchema: strictToolSchema(toolInputJsonSchema(reminder.inputSchema)),
  }
  return [
    '[the one door routed this as a reminder]',
    `${REMINDER_TOOL} (ee tool help): ${JSON.stringify(help)}`,
    `Create it with this tool via ee (["tool","run","${REMINDER_TOOL}"]). If no time is given, file it as a task with ${TASK_TOOL} instead, or ask.`,
  ].join('\n')
}
