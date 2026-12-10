import { describe, expect, it } from 'vitest'
import { connect, fromCanvas, newNode, toCanvas, type Graph } from './canvas-graph'

const T = '00000000-0000-4000-8000-000000000001'
const graph: Graph = {
  nodes: [
    { id: 'trigger', type: 'trigger', position: { x: 0, y: 0 }, data: {} },
    { id: 's1', type: 'sendEmail', position: { x: 0, y: 140 }, data: { templateId: T } },
    { id: 'end', type: 'end', position: { x: 0, y: 280 }, data: {} },
  ],
  edges: [
    { id: 'e1', source: 'trigger', target: 's1' },
    { id: 'e2', source: 's1', target: 'end' },
  ],
}

describe('flow canvas ↔ graph', () => {
  it('round-trips a graph; the trigger cannot be deleted on the canvas', () => {
    const c = toCanvas(graph)
    expect(c.nodes[0]).toMatchObject({ id: 'trigger', deletable: false })
    expect(fromCanvas(c.nodes, c.edges)).toEqual(graph)
  })

  it('keeps only the data a node stores: empty sender and subject go, positions round', () => {
    const c = toCanvas(graph)
    c.nodes[1] = { ...c.nodes[1]!, position: { x: 10.4, y: 150.6 }, data: { templateId: T, from: ' ', subject: ' Hi ', label: 'x' } }
    expect(fromCanvas(c.nodes, c.edges).nodes[1]).toEqual({ id: 's1', type: 'sendEmail', position: { x: 10, y: 151 }, data: { templateId: T, subject: 'Hi' } })
  })

  it('a new connection replaces the step’s other way on; a self-loop is dropped', () => {
    const c = toCanvas(graph)
    const next = connect(c.edges, { source: 's1', target: 'trigger', sourceHandle: null, targetHandle: null })
    expect(next.filter((e) => e.source === 's1')).toEqual([{ id: 'e-s1-trigger', source: 's1', target: 'trigger' }])
    expect(connect(c.edges, { source: 's1', target: 's1', sourceHandle: null, targetHandle: null })).toEqual(c.edges)
  })

  it('new nodes go below the lowest one with data ready to save', () => {
    const c = toCanvas(graph)
    expect(newNode(c.nodes, 'wait', null)).toMatchObject({ type: 'wait', position: { x: 0, y: 420 }, data: { amount: 1, unit: 'days' } })
    expect(newNode(c.nodes, 'sendEmail', T).data).toEqual({ templateId: T })
  })
})
