<script lang="ts">
  import { Handle, Position, type NodeProps } from '@xyflow/svelte'
  import UserPlus from '@lucide/svelte/icons/user-plus'
  import { m } from '$lib/paraglide/messages.js'
  import { flowCanvasLabels } from './context'

  /** Owlery's TriggerNode: a person joins (becomes subscribed on) the list. */
  let { selected }: NodeProps = $props()
  const labels = flowCanvasLabels()
</script>

<div
  class="min-w-48 rounded-lg border bg-card px-3 py-2 text-card-foreground shadow-xs {selected ? 'border-foreground' : 'border-border'}"
  data-testid="flow-node-trigger"
>
  <p class="flex items-center gap-1.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
    <UserPlus class="size-3.5 text-emerald-600 dark:text-emerald-400" />{m.email_flow_node_trigger()}
  </p>
  <p class="mt-0.5 text-sm font-medium">{labels.listName() ?? m.email_flow_choose_list()}</p>
  <Handle type="source" position={Position.Bottom} />
</div>
