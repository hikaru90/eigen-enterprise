import type { Connection, Edge, Node } from '@xyflow/svelte'

/**
 * The flow graph ↔ the canvas (Svelte Flow nodes and edges), pure so the spec
 * covers it. The stored graph is modules/email/platform/flows/engine.ts
 * FlowGraph; the server checks it again on save (graphProblems).
 */

export type GraphNode = {
  id: string
  type: 'trigger' | 'sendEmail' | 'wait' | 'end'
  position: { x: number; y: number }
  data: Record<string, unknown>
}
export type GraphEdge = { id: string; source: string; target: string }
export type Graph = { nodes: GraphNode[]; edges: GraphEdge[] }

export function toCanvas(graph: Graph): { nodes: Node[]; edges: Edge[] } {
  return {
    nodes: graph.nodes.map((n) => ({
      id: n.id,
      type: n.type,
      position: { ...n.position },
      data: { ...n.data },
      // The trigger is the flow's start: it can move, never go.
      ...(n.type === 'trigger' ? { deletable: false } : {}),
    })),
    edges: graph.edges.map((e) => ({ id: e.id, source: e.source, target: e.target })),
  }
}

/** Only the data each node type stores (strict on the server). */
function cleanData(type: GraphNode['type'], data: Record<string, unknown>): Record<string, unknown> {
  if (type === 'sendEmail') {
    const from = typeof data.from === 'string' ? data.from.trim() : ''
    const subject = typeof data.subject === 'string' ? data.subject.trim() : ''
    return { templateId: String(data.templateId ?? ''), ...(from ? { from } : {}), ...(subject ? { subject } : {}) }
  }
  if (type === 'wait') return { amount: Math.max(1, Math.round(Number(data.amount) || 1)), unit: data.unit ?? 'hours' }
  return {}
}

export function fromCanvas(nodes: Node[], edges: Edge[]): Graph {
  return {
    nodes: nodes.map((n) => {
      const type = n.type as GraphNode['type']
      return { id: n.id, type, position: { x: Math.round(n.position.x), y: Math.round(n.position.y) }, data: cleanData(type, n.data) }
    }),
    edges: edges.map((e) => ({ id: e.id, source: e.source, target: e.target })),
  }
}

/**
 * A new connection: a step leads to one next step, so it replaces the step's
 * other way on (Owlery's engine followed only the first edge anyway). A loop
 * onto itself is ignored. Works whether or not the canvas already added it.
 */
export function connect(edges: Edge[], c: Connection): Edge[] {
  if (!c.source || !c.target || c.source === c.target) return edges.filter((e) => e.source !== e.target)
  const kept = edges.filter((e) => e.source !== c.source)
  return [...kept, { id: `e-${c.source}-${c.target}`, source: c.source, target: c.target }]
}

export function newNodeId(type: GraphNode['type']): string {
  return `${type}-${crypto.randomUUID().slice(0, 8)}`
}

/** A new node below the lowest one, its data ready to save. */
export function newNode(nodes: Node[], type: 'sendEmail' | 'wait' | 'end', templateId: string | null): Node {
  const y = nodes.reduce((max, n) => Math.max(max, n.position.y), 0) + 140
  const x = nodes.find((n) => n.type === 'trigger')?.position.x ?? 0
  const data = type === 'sendEmail' ? { templateId: templateId ?? '' } : type === 'wait' ? { amount: 1, unit: 'days' } : {}
  return { id: newNodeId(type), type, position: { x, y }, data }
}
