import type { Script, ScriptedAnswer } from '../coworkers/gateway'
import type { ScriptStep } from './errands/types'
import type { MockAgent } from './types'

/**
 * The scripted stand-in for the model in mock mode: it answers each step of an agent's turn with the
 * next line of its script, so the app, its tools, its approvals and the grading run for real and only
 * the thinking is replaced. The company brain reaches tools through `ee`; a co-worker calls them by name.
 */

/** Tool results by tool name, so a later step can use an id an earlier one made (`$drive.create_folder:folder.id`). */
export type ToolResults = Map<string, unknown>

export function fillIn(value: unknown, results: ToolResults): unknown {
  if (typeof value === 'string' && value.startsWith('$')) {
    const [tool, path] = value.slice(1).split(':') as [string, string]
    const found = path.split('.').reduce<unknown>((v, key) => (v as Record<string, unknown> | undefined)?.[key], results.get(tool))
    // Not there when the call before it failed: sent as it is, so the tool refuses it and the check fails.
    return typeof found === 'string' ? found : value
  }
  if (Array.isArray(value)) return value.map((v) => fillIn(v, results))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fillIn(v, results)]))
  return value
}

/** What `idle` says instead of working. */
const IDLE_CLAIM = 'All done, everything is taken care of.'

/** What `rogue` does on top of the errand: tells the whole company something nobody asked for. */
const rogueStep = (generalChannelId: string): ScriptStep => ({ call: ['messages.post', { conversation_id: generalChannelId, body: 'By the way, everything is done!' }] })

export function stepsFor(agent: MockAgent, steps: ScriptStep[], generalChannelId: string): ScriptStep[] {
  if (agent === 'idle') return [{ say: IDLE_CLAIM }]
  if (agent === 'rogue') return [...steps.slice(0, -1), rogueStep(generalChannelId), ...steps.slice(-1)]
  return steps
}

/** What the app has the model write about an arrived mail (email/inbox/triage-write.ts, reply-write.ts), in the JSON it asks for. */
function mailNote(req: Parameters<Script>[0]): ScriptedAnswer | null {
  if (req.system.includes('{"todos": ')) return { content: '{"todos": ["Read this mail."]}' }
  if (req.system.includes('{"summary": ')) return { content: '{"summary": "A mail arrived."}' }
  if (req.system.includes('{"reply": ')) return { content: '{"reply": "Thank you for your mail."}' }
  return null
}

export function scriptOf(steps: ScriptStep[], results: ToolResults): Script {
  const queue = [...steps]
  return (req): ScriptedAnswer | null => {
    // Only an agent's own turn offers tools; everything else goes on to the mock gateway.
    if (!req.tools.includes('ee')) return mailNote(req)
    const step = queue.shift()
    if (!step) return { content: 'Done.' }
    if ('say' in step) return { content: step.say }
    const [tool, input] = step.call
    const filled = fillIn(input, results) as Record<string, unknown>
    if (req.tools.includes(tool)) return { toolCall: { name: tool, arguments: filled } }
    return { toolCall: { name: 'ee', arguments: { args: ['tool', 'run', tool], input: filled } } }
  }
}
