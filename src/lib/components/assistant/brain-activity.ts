import type { ChatProgressEvent } from '$lib/chat/consume-chat-ndjson'
import { MEMORY_CAPTURE_TOOL } from '$lib/chat/chat-stream-types'

/**
 * What the company brain is doing right now, for the step line in the Ask pill (owner,
 * 2026-12-19): each chat stream event names a step, the pill shows its name.
 *
 * Structural only — the event's type and the tool's exact registry name, never a reading of
 * any text. Tools not named here are "working"; the brain's own `ee` CLI commands (anything
 * but `ee tool run <name>`, which the engine reports as <name>) are "cli".
 */
export type BrainActivityKind =
  | 'thinking'
  | 'searching'
  | 'reading'
  | 'writing'
  | 'sorting'
  | 'working'
  | 'waiting'
  | 'remembering'
  | 'cli'
  | 'done'
  | 'error'

/** `at`: when it began (ms, Date.now()). */
export type BrainActivity = { kind: BrainActivityKind; at: number }

/** The brain's CLI meta tool (src/cli/brain-tool.ts EE_AGENT_TOOL_NAME). */
const EE_TOOL = 'ee'

/** Registry tools that look something up. */
const SEARCH_TOOLS: ReadonlySet<string> = new Set([
  'brain.search',
  'brain.wiki_search',
  'memory.search',
  'memory.retrieve_thoughts',
  'memory.search_text_files',
  'messages.search',
  'email.contact_search',
  'search.quick',
])

/** Registry tools that read one thing (a page, a file, a mail, a thread). */
const READ_TOOLS: ReadonlySet<string> = new Set([
  'brain.wiki_read',
  'brain.overview',
  'memory.read',
  'memory.get_thought',
  'drive.read',
  'drive.sheet_read',
  'email.mail_read',
  'messages.read',
  'messages.thread',
])

export function activityKindForTool(tool: string): BrainActivityKind {
  if (tool === EE_TOOL) return 'cli'
  if (tool === MEMORY_CAPTURE_TOOL) return 'remembering'
  if (SEARCH_TOOLS.has(tool)) return 'searching'
  if (READ_TOOLS.has(tool)) return 'reading'
  return 'working'
}

/** The step one stream event starts; null keeps whatever was showing. */
export function activityKindForEvent(event: ChatProgressEvent): BrainActivityKind | null {
  switch (event.type) {
    case 'turn.accepted':
    case 'thinking':
      return 'thinking'
    case 'tool_call':
    case 'tool_executing':
    case 'tool_progress':
    case 'tool.preview':
      return activityKindForTool(event.tool)
    // A result came back: the brain reads it before its next step.
    case 'tool_result':
    case 'tool.finished':
      return event.failed ? 'thinking' : 'reading'
    case 'message_delta':
      return 'writing'
    case 'approval.required':
      return 'waiting'
    case 'memory.saved':
      return 'remembering'
    case 'agent_progress':
      return null
  }
}

/** The step to name while the brain is busy: its current one, thinking until the first. */
export function busyStep(activity: BrainActivity | null): BrainActivityKind {
  if (!activity || activity.kind === 'done' || activity.kind === 'error') return 'thinking'
  return activity.kind
}
