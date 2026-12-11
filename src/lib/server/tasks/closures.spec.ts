import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { memoryManifest } from '../../core-modules/memory/manifest'
import { orchestratorManifest } from '../../core-modules/orchestrator/manifest'

/**
 * Closure drift guard (plan/phase-projects-gtd.md, Risks): every completion path writes
 * task_closure. Two halves:
 * 1. Every registry tool that completes or reopens a task is listed here with the writer it ends
 *    in — a rename or a removal fails, and a new completion tool must be added (and hooked).
 * 2. Every source file that writes a task's completion state is reviewed here: a writer must call
 *    the closure record itself; a new writer fails until it is hooked and listed.
 */

const ROOT = join(__dirname, '../../../..')

/** Completion/reopen tools → the writer they end in (each writer is checked in part 2). */
const COMPLETION_TOOLS: Record<string, string> = {
  'memory.complete_task': 'src/lib/server/memory/lifecycle.ts',
  'memory.set_thought_status': 'src/lib/server/memory/lifecycle.ts',
  'memory.set_timeline_item_status': 'src/lib/server/memory/lifecycle.ts',
  'memory.apply_project_review': 'src/lib/server/memory/lifecycle.ts',
  'memory.lightning_answer': 'src/lib/server/memory/lifecycle.ts',
  'tasks.complete': 'src/lib/server/memory/assigned-tasks/db-store.ts',
  'roadmap.add_item': 'src/lib/core-modules/orchestrator/roadmap/store.ts',
  'roadmap.update_item': 'src/lib/core-modules/orchestrator/roadmap/store.ts',
}

/**
 * Files that touch a task's completion columns. 'records' = writes completion and must call the
 * closure record; anything else says why it needs none.
 */
const COMPLETION_WRITERS: Record<string, 'records' | string> = {
  'src/lib/server/memory/lifecycle.ts': 'records',
  'src/lib/server/memory/assigned-tasks/db-store.ts': 'records',
  // The connected-agent callback (/api/agents/callback/complete), not a registry tool.
  'src/lib/server/agents/complete-assignment.ts': 'records',
  'src/lib/core-modules/orchestrator/roadmap/store.ts': 'records',
  'src/lib/core-modules/orchestrator/roadmap/task-mapping.ts': 'pure mapping, applied by roadmap/store.ts',
  'src/lib/server/agents/assign-thought.ts': 'creates assignments, never completes one',
  'src/lib/server/memory/temporal-event-list.ts': 'reads only',
  'src/lib/server/db/brain.schema.ts': 'schema',
}

const WRITES_COMPLETION = /lifecycleCompletedAt:|lifecycle_completed_at\s*=|\.update\(assignedTasks\)|\.update\(agentTaskAssignment\)/
const CALLS_CLOSURE = /\b(recordClosure|removeClosure|syncThoughtClosure)\b/

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (name === 'node_modules' || name === 'paraglide' || name.startsWith('.')) return []
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.ts$/.test(name) && !/\.spec\.ts$/.test(name) ? [relative(ROOT, path)] : []
  })
}

describe('task closures: every completion path writes one', () => {
  it('lists every completion tool, and each is registered', () => {
    const registered = new Set([...memoryManifest.tools, ...orchestratorManifest.tools])
    for (const name of Object.keys(COMPLETION_TOOLS)) expect(registered.has(name), name).toBe(true)
    for (const writer of new Set(Object.values(COMPLETION_TOOLS))) expect(COMPLETION_WRITERS[writer], writer).toBe('records')
  })

  it('every file writing completion state is reviewed, and writers call the closure record', () => {
    const touching = [...sourceFiles(join(ROOT, 'src')), ...sourceFiles(join(ROOT, 'modules'))].filter((f) =>
      WRITES_COMPLETION.test(readFileSync(join(ROOT, f), 'utf8')),
    )
    expect(touching.sort()).toEqual(Object.keys(COMPLETION_WRITERS).sort())
    for (const [file, role] of Object.entries(COMPLETION_WRITERS)) {
      if (role === 'records') expect(CALLS_CLOSURE.test(readFileSync(join(ROOT, file), 'utf8')), file).toBe(true)
    }
  })
})
