import { z } from 'zod'

/**
 * The flow engine, ported from Owlery's flow-engine: a flow is a node graph
 * (the canvas editor) — one trigger (a contact becomes subscribed on a list),
 * then send-email, wait and end nodes joined by edges. Each contact's run is
 * an enrollment that remembers the node it is at and, while waiting, until
 * when. `nextAction` is pure: the runner applies its answer and asks again.
 *
 * Owlery's engine follows a node's first outgoing edge; here a node may have
 * at most one (checked on save), so what the canvas shows is what runs.
 *
 * Flows saved before the graph (an ordered step list) are carried over by
 * migration 0278 as a chain; `chainGraph` / `chainSteps` convert between the
 * two so the tools still take a step list and an older release keeps reading
 * `steps` after a rollback.
 */

export const WAIT_UNITS = ['minutes', 'hours', 'days'] as const
export const FLOW_NODE_TYPES = ['trigger', 'sendEmail', 'wait', 'end'] as const
export type FlowNodeType = (typeof FLOW_NODE_TYPES)[number]

export const TRIGGER_NODE_ID = 'trigger'
export const END_NODE_ID = 'end'

const position = z.object({ x: z.number().finite(), y: z.number().finite() })
const nodeId = z.string().min(1).max(100)

export const sendEmailData = z
  .object({
    templateId: z.uuid(),
    /** One of the senders; the default sender when omitted. */
    from: z.email().optional(),
    /** Overrides the template's subject (Owlery's node subject); {{ variables }} work. */
    subject: z.string().trim().min(1).max(998).optional(),
  })
  .strict()

export const waitData = z
  .object({
    amount: z.number().int().min(1).max(365),
    unit: z.enum(WAIT_UNITS),
  })
  .strict()

const empty = z.object({}).strict()

export const flowNode = z.discriminatedUnion('type', [
  z.object({ id: nodeId, type: z.literal('trigger'), position, data: empty }).strict(),
  z.object({ id: nodeId, type: z.literal('sendEmail'), position, data: sendEmailData }).strict(),
  z.object({ id: nodeId, type: z.literal('wait'), position, data: waitData }).strict(),
  z.object({ id: nodeId, type: z.literal('end'), position, data: empty }).strict(),
])

export const flowEdge = z
  .object({
    id: z.string().min(1).max(200),
    source: nodeId,
    target: nodeId,
    sourceHandle: z.string().max(100).nullable().optional(),
    targetHandle: z.string().max(100).nullable().optional(),
  })
  .strict()

export const flowGraph = z
  .object({
    nodes: z.array(flowNode).min(1).max(200),
    edges: z.array(flowEdge).max(400),
  })
  .strict()

export type FlowNode = z.infer<typeof flowNode>
export type FlowEdge = z.infer<typeof flowEdge>
export type FlowGraph = z.infer<typeof flowGraph>
export type SendNode = Extract<FlowNode, { type: 'sendEmail' }>
export type WaitNode = Extract<FlowNode, { type: 'wait' }>

// ─── the step list (before the graph; still the tools' short form) ─────────

export const flowStep = z.discriminatedUnion('type', [
  z.object({
    id: z.string().min(1),
    type: z.literal('wait'),
    amount: z.number().int().min(1).max(365),
    unit: z.enum(WAIT_UNITS),
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal('send'),
    templateId: z.uuid(),
    /** One of the senders; the default sender when omitted. */
    from: z.email().optional(),
    /** Overrides the template's subject. */
    subject: z.string().trim().min(1).max(998).optional(),
  }),
])

export type FlowStep = z.infer<typeof flowStep>
export const flowSteps = z.array(flowStep).max(50)

const ROW = 140

/** A step list as Owlery's graph: trigger → step 1 → … → end (the step ids become node ids). */
export function chainGraph(steps: FlowStep[]): FlowGraph {
  const nodes: FlowNode[] = [{ id: TRIGGER_NODE_ID, type: 'trigger', position: { x: 0, y: 0 }, data: {} }]
  steps.forEach((s, i) => {
    const pos = { x: 0, y: (i + 1) * ROW }
    if (s.type === 'wait') nodes.push({ id: s.id, type: 'wait', position: pos, data: { amount: s.amount, unit: s.unit } })
    else
      nodes.push({
        id: s.id,
        type: 'sendEmail',
        position: pos,
        data: { templateId: s.templateId, ...(s.from ? { from: s.from } : {}), ...(s.subject ? { subject: s.subject } : {}) },
      })
  })
  nodes.push({ id: END_NODE_ID, type: 'end', position: { x: 0, y: (steps.length + 1) * ROW }, data: {} })
  const ids = [TRIGGER_NODE_ID, ...steps.map((s) => s.id), END_NODE_ID]
  const edges: FlowEdge[] = ids.slice(0, -1).map((source, i) => ({ id: `e-${source}-${ids[i + 1]}`, source, target: ids[i + 1]! }))
  return { nodes, edges }
}

/** A new flow: the trigger joined to an end (Owlery's defaultFlowGraph). */
export function defaultFlowGraph(): FlowGraph {
  return chainGraph([])
}

export function findNode(graph: FlowGraph, id: string): FlowNode | null {
  return graph.nodes.find((n) => n.id === id) ?? null
}

/** The node an edge leads to from `fromId` (at most one, see validateGraph); null at the end of a path. */
export function nextNodeId(graph: FlowGraph, fromId: string): string | null {
  return graph.edges.find((e) => e.source === fromId)?.target ?? null
}

export function triggerNode(graph: FlowGraph): FlowNode {
  const t = graph.nodes.find((n) => n.type === 'trigger')
  if (!t) throw new Error('flow graph without a trigger node')
  return t
}

/** The nodes reachable from the trigger, in path order (the trigger itself left out). */
export function pathFromTrigger(graph: FlowGraph): FlowNode[] {
  const out: FlowNode[] = []
  const seen = new Set<string>()
  let id = nextNodeId(graph, triggerNode(graph).id)
  while (id && !seen.has(id)) {
    seen.add(id)
    const node = findNode(graph, id)
    if (!node) break
    out.push(node)
    id = nextNodeId(graph, id)
  }
  return out
}

/**
 * The graph as a step list when it is one chain from the trigger through every
 * send and wait node (an end node or none closing it); null when it is not.
 * Written to `steps` for an older release (rollback safety).
 */
export function chainSteps(graph: FlowGraph): FlowStep[] | null {
  const path = pathFromTrigger(graph)
  const work = graph.nodes.filter((n) => n.type === 'sendEmail' || n.type === 'wait')
  const onPath = path.filter((n) => n.type === 'sendEmail' || n.type === 'wait')
  if (onPath.length !== work.length) return null
  const steps: FlowStep[] = []
  for (const n of path) {
    if (n.type === 'end') break
    if (n.type === 'wait') steps.push({ id: n.id, type: 'wait', amount: n.data.amount, unit: n.data.unit })
    else if (n.type === 'sendEmail') steps.push({ id: n.id, type: 'send', ...n.data })
  }
  return steps
}

/** An enrollment's position in `steps` for an older release: the node's index on the chain (its length at the end). */
export function chainIndex(graph: FlowGraph, nodeId: string | null): number {
  const steps = chainSteps(graph)
  if (!steps) return 0
  if (nodeId === null) return steps.length
  const i = steps.findIndex((s) => s.id === nodeId)
  return i === -1 ? steps.length : i
}

/**
 * Everything wrong with a graph, in plain words ([] = fine): one trigger,
 * unique ids, edges between existing nodes, nothing into the trigger or out of
 * an end, at most one way on from a node, no loop.
 */
export function graphProblems(graph: FlowGraph): string[] {
  const problems: string[] = []
  const triggers = graph.nodes.filter((n) => n.type === 'trigger')
  if (triggers.length !== 1) problems.push('A flow has exactly one trigger.')
  const ids = new Set<string>()
  for (const n of graph.nodes) {
    if (ids.has(n.id)) problems.push(`Two steps share the id "${n.id}".`)
    ids.add(n.id)
  }
  const edgeIds = new Set<string>()
  const outgoing = new Map<string, number>()
  for (const e of graph.edges) {
    if (edgeIds.has(e.id)) problems.push(`Two connections share the id "${e.id}".`)
    edgeIds.add(e.id)
    const source = findNode(graph, e.source)
    const target = findNode(graph, e.target)
    if (!source || !target) {
      problems.push('A connection points to a step that is gone; remove it.')
      continue
    }
    if (e.source === e.target) problems.push('A step cannot lead to itself.')
    if (target.type === 'trigger') problems.push('Nothing can lead into the trigger.')
    if (source.type === 'end') problems.push('An end step cannot lead anywhere.')
    outgoing.set(e.source, (outgoing.get(e.source) ?? 0) + 1)
  }
  for (const [id, n] of outgoing) if (n > 1) problems.push(`The step "${id}" leads to ${n} steps; a step leads to one next step.`)
  if (problems.length === 0 && triggers.length === 1) {
    const seen = new Set<string>()
    let id: string | null = triggers[0]!.id
    while (id) {
      if (seen.has(id)) {
        problems.push('The flow runs in a loop; a path must end.')
        break
      }
      seen.add(id)
      id = nextNodeId(graph, id)
    }
  }
  return problems
}

// ─── running ─────────────────────────────────────────────────────────────────

export type EnrollmentState = { nodeId: string | null; waitUntil: Date | null }

export type FlowAction =
  | { type: 'complete'; nodeId: string | null }
  | { type: 'exit'; reason: string; nodeId: string | null }
  | { type: 'start_wait'; until: Date; node: WaitNode }
  | { type: 'still_waiting'; until: Date }
  | { type: 'advance'; from: FlowNode; to: string | null }
  | { type: 'send'; node: SendNode; next: string | null }

const UNIT_MS: Record<(typeof WAIT_UNITS)[number], number> = { minutes: 60_000, hours: 3_600_000, days: 86_400_000 }

export function waitMs(data: z.infer<typeof waitData>): number {
  return data.amount * UNIT_MS[data.unit]
}

/** Where a new enrollment starts: the node after the trigger (null = nothing to do). */
export function entryNodeId(graph: FlowGraph): string | null {
  return nextNodeId(graph, triggerNode(graph).id)
}

/**
 * What the enrollment does next. A contact who is no longer subscribed leaves
 * the flow; a wait first schedules itself, then advances once its time has
 * come; a send node sends and advances; an end (or a path that stops) completes.
 */
export function nextAction(graph: FlowGraph, enrollment: EnrollmentState, contact: { status: string }, now: Date): FlowAction {
  if (contact.status !== 'subscribed') return { type: 'exit', reason: 'The contact is no longer subscribed.', nodeId: enrollment.nodeId }
  if (enrollment.nodeId === null) return { type: 'complete', nodeId: null }
  const node = findNode(graph, enrollment.nodeId)
  if (!node) return { type: 'exit', reason: 'The flow no longer has the step this person was at.', nodeId: enrollment.nodeId }
  switch (node.type) {
    case 'end':
      return { type: 'complete', nodeId: node.id }
    case 'trigger':
      return { type: 'advance', from: node, to: nextNodeId(graph, node.id) }
    case 'wait':
      if (!enrollment.waitUntil) return { type: 'start_wait', until: new Date(now.getTime() + waitMs(node.data)), node }
      if (enrollment.waitUntil.getTime() > now.getTime()) return { type: 'still_waiting', until: enrollment.waitUntil }
      return { type: 'advance', from: node, to: nextNodeId(graph, node.id) }
    case 'sendEmail':
      return { type: 'send', node, next: nextNodeId(graph, node.id) }
  }
}

/** Plain words for a node (editor, log). */
export function describeNode(node: FlowNode, templateName?: string): string {
  switch (node.type) {
    case 'trigger':
      return 'Joins the list'
    case 'end':
      return 'End'
    case 'wait':
      return `Wait ${node.data.amount} ${node.data.amount === 1 ? node.data.unit.slice(0, -1) : node.data.unit}`
    case 'sendEmail':
      return `Send “${templateName ?? 'a template'}”${node.data.from ? ` from ${node.data.from}` : ''}`
  }
}
