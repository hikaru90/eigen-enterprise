import type { NucleusChatEntry } from './nucleus-chat'

type ToolStepEntry = Extract<NucleusChatEntry, { role: 'tool_preview' }>

/** One row of the transcript: an entry as it is, or a run of tool steps folded into one line. */
export type TranscriptGroup =
  | { kind: 'entry'; key: string; entry: NucleusChatEntry }
  | { kind: 'tools'; key: string; steps: ToolStepEntry[] }

/**
 * The transcript as the chat shows it (wish 9a507e8b): consecutive tool steps
 * fold into one quiet, collapsed line; replies, reasoning, approval cards and
 * the person's messages stay in place. Structure only (the entry's role).
 */
export function transcriptGroups(entries: readonly NucleusChatEntry[]): TranscriptGroup[] {
  const out: TranscriptGroup[] = []
  for (const entry of withRetriedSteps(entries)) {
    if (entry.role === 'tool_preview') {
      const last = out.at(-1)
      if (last?.kind === 'tools') last.steps.push(entry)
      else out.push({ kind: 'tools', key: `tools-${entry.key}`, steps: [entry] })
      continue
    }
    out.push({ kind: 'entry', key: entry.key, entry })
  }
  return out
}

/** What the folded line says: how many tools, the latest one, and whether one still runs or failed. */
export function toolGroupSummary(steps: readonly ToolStepEntry[]): {
  count: number
  running: boolean
  failed: number
  last: string
} {
  return {
    count: steps.length,
    running: steps.some((s) => s.status === 'running'),
    failed: steps.filter((s) => s.status === 'failed').length,
    last: steps.at(-1)!.tool,
  }
}

/**
 * A step that failed on the agent's own call (`correctable`: bad input, a tool that does not
 * exist …) and was followed by another tool step before the person wrote again reads as
 * "retried", not "failed": the agent corrected it and went on. A correctable failure that
 * ended the turn's tool work, and every other failure, stays failed. Structure only (the
 * entries' order and roles, the step's recorded flag).
 */
export function withRetriedSteps(entries: readonly NucleusChatEntry[]): NucleusChatEntry[] {
  const out = [...entries]
  let laterStepInTurn = false
  for (let i = out.length - 1; i >= 0; i--) {
    const entry = out[i]!
    if (entry.role === 'user') {
      laterStepInTurn = false
      continue
    }
    if (entry.role !== 'tool_preview') continue
    if (entry.status === 'failed' && entry.correctable && laterStepInTurn) out[i] = { ...entry, status: 'retried' }
    laterStepInTurn = true
  }
  return out
}
