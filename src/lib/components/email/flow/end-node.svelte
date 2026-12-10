<script lang="ts">
  import { Handle, Position, type NodeProps } from '@xyflow/svelte'
  import Flag from '@lucide/svelte/icons/flag'
  import { m } from '$lib/paraglide/messages.js'

  /** Owlery's EndNode: the person is done with the flow. */
  let { selected }: NodeProps = $props()
</script>

<div
  class="min-w-32 rounded-lg border bg-muted px-3 py-2 text-card-foreground {selected ? 'border-foreground' : 'border-border'}"
  data-testid="flow-node-end"
>
  <Handle type="target" position={Position.Top} />
  <p class="flex items-center gap-1.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
    <Flag class="size-3.5" />{m.email_flow_node_end()}
  </p>
</div>
