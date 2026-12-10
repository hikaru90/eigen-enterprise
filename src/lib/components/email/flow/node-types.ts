import type { NodeTypes } from '@xyflow/svelte'
import EndNode from './end-node.svelte'
import SendNode from './send-node.svelte'
import TriggerNode from './trigger-node.svelte'
import WaitNode from './wait-node.svelte'

/** The canvas node per flow node type (modules/email/platform/flows/engine.ts FLOW_NODE_TYPES). */
export const flowNodeTypes: NodeTypes = {
  trigger: TriggerNode,
  sendEmail: SendNode,
  wait: WaitNode,
  end: EndNode,
}
