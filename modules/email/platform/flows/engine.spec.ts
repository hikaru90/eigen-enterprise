import { describe, expect, it } from 'vitest'
import {
  chainGraph,
  chainIndex,
  chainSteps,
  defaultFlowGraph,
  describeNode,
  END_NODE_ID,
  entryNodeId,
  flowGraph,
  graphProblems,
  nextAction,
  nextNodeId,
  pathFromTrigger,
  TRIGGER_NODE_ID,
  type FlowGraph,
  type FlowStep,
} from './engine'

const T = '00000000-0000-4000-8000-000000000001'
const steps: FlowStep[] = [
  { id: 's1', type: 'send', templateId: T },
  { id: 'w1', type: 'wait', amount: 2, unit: 'days' },
  { id: 's2', type: 'send', templateId: T, from: 'news@k.test', subject: 'Hi {{ firstName }}' },
]
const graph = chainGraph(steps)
const now = new Date('2026-11-04T12:00:00Z')
const subscribed = { status: 'subscribed' }
const node = (id: string) => graph.nodes.find((n) => n.id === id)!

describe('flow graph (Owlery flow-service / flow-engine)', () => {
  it('a new flow is the trigger joined to an end (defaultFlowGraph)', () => {
    const g = defaultFlowGraph()
    expect(g.nodes.map((n) => n.type)).toEqual(['trigger', 'end'])
    expect(nextNodeId(g, TRIGGER_NODE_ID)).toBe(END_NODE_ID)
    expect(nextNodeId(g, END_NODE_ID)).toBeNull()
  })

  it('nextNodeId follows the outgoing edge', () => {
    expect(nextNodeId(graph, TRIGGER_NODE_ID)).toBe('s1')
    expect(nextNodeId(graph, 's2')).toBe(END_NODE_ID)
    expect(entryNodeId(graph)).toBe('s1')
  })

  it('a step list becomes a chain and back, node ids kept (migration 0275 carry-over)', () => {
    expect(flowGraph.parse(graph)).toEqual(graph)
    expect(pathFromTrigger(graph).map((n) => n.id)).toEqual(['s1', 'w1', 's2', END_NODE_ID])
    expect(chainSteps(graph)).toEqual(steps)
    expect(chainIndex(graph, 'w1')).toBe(1)
    expect(chainIndex(graph, END_NODE_ID)).toBe(3)
    expect(chainIndex(graph, null)).toBe(3)
  })

  it('a send or wait off the main path is no chain: steps stay empty for an older release', () => {
    const g: FlowGraph = {
      ...graph,
      nodes: [...graph.nodes, { id: 'loose', type: 'wait', position: { x: 300, y: 0 }, data: { amount: 1, unit: 'hours' } }],
    }
    expect(chainSteps(g)).toBeNull()
    expect(chainIndex(g, 's1')).toBe(0)
    expect(graphProblems(g)).toEqual([])
  })

  it('refuses two ways on, a loop, edges into the trigger or out of an end, and a second trigger', () => {
    const twoWays: FlowGraph = { ...graph, edges: [...graph.edges, { id: 'x', source: 's1', target: 's2' }] }
    expect(graphProblems(twoWays)).toEqual(['The step "s1" leads to 2 steps; a step leads to one next step.'])
    const loop: FlowGraph = {
      nodes: graph.nodes.filter((n) => n.id !== END_NODE_ID),
      edges: [...graph.edges.filter((e) => e.target !== END_NODE_ID), { id: 'back', source: 's2', target: 's1' }],
    }
    expect(graphProblems(loop)).toEqual(['The flow runs in a loop; a path must end.'])
    const intoTrigger: FlowGraph = { ...graph, edges: [...graph.edges, { id: 'y', source: END_NODE_ID, target: TRIGGER_NODE_ID }] }
    expect(graphProblems(intoTrigger)).toContain('Nothing can lead into the trigger.')
    expect(graphProblems(intoTrigger)).toContain('An end step cannot lead anywhere.')
    const twoTriggers: FlowGraph = { ...graph, nodes: [...graph.nodes, { id: 't2', type: 'trigger', position: { x: 0, y: 0 }, data: {} }] }
    expect(graphProblems(twoTriggers)).toContain('A flow has exactly one trigger.')
    const dangling: FlowGraph = { ...graph, edges: [...graph.edges, { id: 'z', source: 's1', target: 'gone' }] }
    expect(graphProblems(dangling)).toContain('A connection points to a step that is gone; remove it.')
  })

  it('a send node takes a template, an optional sender and an optional subject; incomplete ones are refused', () => {
    const bad = { ...graph, nodes: [...graph.nodes, { id: 'n', type: 'sendEmail', position: { x: 0, y: 0 }, data: { templateId: '' } }] }
    expect(flowGraph.safeParse(bad).success).toBe(false)
    const unknown = { ...graph, nodes: [...graph.nodes, { id: 'n', type: 'branch', position: { x: 0, y: 0 }, data: {} }] }
    expect(flowGraph.safeParse(unknown).success).toBe(false)
  })
})

describe('nextAction (flow engine)', () => {
  it('sends at a send node and names the node after it', () => {
    expect(nextAction(graph, { nodeId: 's1', waitUntil: null }, subscribed, now)).toEqual({ type: 'send', node: node('s1'), next: 'w1' })
  })

  it('a wait first schedules itself, then waits, then advances (Owlery: schedules a wait and resumes past it)', () => {
    const start = nextAction(graph, { nodeId: 'w1', waitUntil: null }, subscribed, now)
    expect(start).toEqual({ type: 'start_wait', until: new Date('2026-11-06T12:00:00Z'), node: node('w1') })
    const until = new Date('2026-11-06T12:00:00Z')
    expect(nextAction(graph, { nodeId: 'w1', waitUntil: until }, subscribed, now)).toEqual({ type: 'still_waiting', until })
    expect(nextAction(graph, { nodeId: 'w1', waitUntil: until }, subscribed, new Date('2026-11-06T12:00:01Z'))).toEqual({
      type: 'advance',
      from: node('w1'),
      to: 's2',
    })
  })

  it('an end node completes (Owlery: completes a linear end-only flow); so does a path that stops', () => {
    expect(nextAction(graph, { nodeId: END_NODE_ID, waitUntil: null }, subscribed, now)).toEqual({ type: 'complete', nodeId: END_NODE_ID })
    expect(nextAction(graph, { nodeId: null, waitUntil: null }, subscribed, now)).toEqual({ type: 'complete', nodeId: null })
    expect(entryNodeId(defaultFlowGraph())).toBe(END_NODE_ID)
  })

  it('an unsubscribed contact leaves the flow', () => {
    expect(nextAction(graph, { nodeId: 's1', waitUntil: null }, { status: 'unsubscribed' }, now)).toEqual({
      type: 'exit',
      reason: 'The contact is no longer subscribed.',
      nodeId: 's1',
    })
  })

  it('a node that was deleted from the flow exits the person with the reason (Owlery: missing_node)', () => {
    expect(nextAction(graph, { nodeId: 'gone', waitUntil: null }, subscribed, now)).toMatchObject({ type: 'exit', nodeId: 'gone' })
  })

  it('describes nodes in plain words', () => {
    expect(describeNode(node('w1'))).toBe('Wait 2 days')
    expect(describeNode({ id: 'w', type: 'wait', position: { x: 0, y: 0 }, data: { amount: 1, unit: 'hours' } })).toBe('Wait 1 hour')
    expect(describeNode(node('s2'), 'Welcome')).toBe('Send “Welcome” from news@k.test')
    expect(describeNode(node(END_NODE_ID))).toBe('End')
  })
})
