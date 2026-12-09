import { and, eq } from 'drizzle-orm'
import { queueCapture } from '$lib/server/capture/queue-capture'
import { decryptTenantValue } from '$lib/server/crypto/tenant-encryption'
import { getDb } from '$lib/server/db'
import { agentTaskAssignment, connectedAgent, thought } from '$lib/server/db/schema'
import { recordClosure, thoughtClosureFacts } from '$lib/server/tasks/closures'

export type CompleteAgentAssignmentInput = {
  userId: string
  agentId: string
  assignmentId: string
  status: 'completed' | 'failed'
  resultSummary?: string
  captureText?: string
}

export type CompleteAgentAssignmentResult = {
  assignmentId: string
  status: 'completed' | 'failed'
  resultThoughtId: string | null
}

export async function completeAgentAssignment(
  input: CompleteAgentAssignmentInput,
): Promise<CompleteAgentAssignmentResult> {
  const db = getDb()

  const [assignment] = await db
    .select({
      id: agentTaskAssignment.id,
      agentId: agentTaskAssignment.agentId,
      thoughtId: agentTaskAssignment.thoughtId,
      status: agentTaskAssignment.status,
    })
    .from(agentTaskAssignment)
    .where(
      and(
        eq(agentTaskAssignment.userId, input.userId),
        eq(agentTaskAssignment.id, input.assignmentId),
        eq(agentTaskAssignment.agentId, input.agentId),
      ),
    )
    .limit(1)

  if (!assignment) {
    throw new Error('Task assignment not found')
  }

  if (assignment.status === 'completed' || assignment.status === 'failed') {
    throw new Error('Task assignment is already terminal')
  }

  let resultThoughtId: string | null = null
  const captureText = input.captureText?.trim()
  if (captureText && input.status === 'completed') {
    const [agent] = await db
      .select({ name: connectedAgent.name })
      .from(connectedAgent)
      .where(and(eq(connectedAgent.userId, input.userId), eq(connectedAgent.id, input.agentId)))
      .limit(1)
    const captured = await queueCapture(input.userId, captureText, {
      source: 'agent',
      author: 'agent',
      authorLabel: agent?.name ?? 'Agent',
      authorKeyId: null,
    })
    resultThoughtId = captured.thoughtId
  }

  const summary = input.resultSummary?.trim() || null
  const now = new Date()

  const assignmentPatch: {
    status: typeof input.status
    resultSummary: string | null
    resultThoughtId: string | null
    completedAt: Date
    startedAt?: Date
    lastError: string | null
  } = {
    status: input.status,
    resultSummary: summary,
    resultThoughtId,
    completedAt: now,
    lastError: input.status === 'failed' ? summary : null,
  }

  if (assignment.status === 'pending' || assignment.status === 'delivered') {
    assignmentPatch.startedAt = now
  }

  await db
    .update(agentTaskAssignment)
    .set(assignmentPatch)
    .where(eq(agentTaskAssignment.id, assignment.id))

  if (input.status === 'completed') await recordAgentClosure(input.userId, assignment.id, assignment.thoughtId, now)

  return {
    assignmentId: assignment.id,
    status: input.status,
    resultThoughtId,
  }
}

/** The task-closure record (plan/phase-projects-gtd.md): the person the agent works for closed it. */
async function recordAgentClosure(userId: string, assignmentId: string, thoughtId: string, closedAt: Date): Promise<void> {
  const db = getDb()
  const facts = await thoughtClosureFacts(db, userId, thoughtId)
  const shared = facts?.shared === true
  let title: string | null = null
  if (shared) {
    const [row] = await db
      .select({ text: thought.normalizedText, enc: thought.normalizedTextEncrypted })
      .from(thought)
      .where(and(eq(thought.id, thoughtId), eq(thought.userId, userId)))
      .limit(1)
    const plain = row?.enc
      ? await decryptTenantValue({ userId, table: 'thought', column: 'normalized_text', ciphertext: row.enc })
      : (row?.text ?? '')
    title = plain.split('\n')[0]!.slice(0, 200)
  }
  await recordClosure(db, {
    principalId: userId,
    taskStore: 'agent',
    taskRef: assignmentId,
    closedAt,
    projectEntityId: facts?.projectEntityId ?? null,
    shared: shared && !!title?.trim(),
    title,
  })
}
