import { getContext, setContext } from 'svelte'

/**
 * What the flow canvas's nodes show beyond their own data: template names
 * (a send node stores only the template id) and the trigger list's name.
 */
export type FlowCanvasLabels = {
  templateName(id: string): string | null
  listName(): string | null
}

const KEY = Symbol('ee-flow-canvas')

export function setFlowCanvasLabels(labels: FlowCanvasLabels): void {
  setContext(KEY, labels)
}

export function flowCanvasLabels(): FlowCanvasLabels {
  const labels = getContext<FlowCanvasLabels | undefined>(KEY)
  if (!labels) throw new Error('flow canvas node rendered outside the flow editor (setFlowCanvasLabels)')
  return labels
}
