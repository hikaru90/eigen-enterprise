/**
 * A co-worker's pinned core (progressive disclosure, AgentConfig.directTools): the only registry
 * tools its model is handed directly, with their schemas, every turn. Every other tool within its
 * own roles stays reachable through the runtime's `ee` meta tool (discovery + `tool run`, same
 * permission / approval / audit path, run as the co-worker itself). What belongs here: what its
 * prompts tell it to use (tasks.complete, messages.read / messages.thread for older messages) and
 * a few everyday reads and writes of a colleague. Not messages.post or tasks.comment: the turn
 * posts its answer for it (prompt.ts). Keep it small — agents.spec.ts guards its size and
 * src/lib/server/boot.wiring.spec.ts that every name is registered.
 */
export const COWORKER_DIRECT_TOOLS: readonly string[] = [
  // Its tasks and its conversations.
  'tasks.list',
  'tasks.complete',
  'messages.list_channels',
  'messages.read',
  'messages.thread',
  // Who is who.
  'org.chart',
  'contacts.list',
  'calendar.list',
  // Its own Memory.
  'memory.retrieve_thoughts',
  'memory.capture_thought',
  'memory.search_text_files',
  'memory.get_text_file',
  // Documents in Drive.
  'drive.list',
  'drive.read',
  'drive.create_document',
  'drive.write_text',
  // The web.
  'web.search',
  'web.fetch',
]
