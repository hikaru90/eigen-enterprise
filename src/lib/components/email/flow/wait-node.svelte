<script lang="ts">
  import { Handle, Position, type NodeProps } from '@xyflow/svelte'
  import Clock from '@lucide/svelte/icons/clock'
  import { m } from '$lib/paraglide/messages.js'

  /** Owlery's WaitNode: minutes, hours or days. */
  let { data, selected }: NodeProps = $props()
  const d = $derived(data as { amount?: number; unit?: 'minutes' | 'hours' | 'days' })
  const UNIT = { minutes: m.email_flow_unit_minutes, hours: m.email_flow_unit_hours, days: m.email_flow_unit_days }
</script>

<div
  class="min-w-40 rounded-lg border bg-card px-3 py-2 text-card-foreground shadow-xs {selected ? 'border-foreground' : 'border-border'}"
  data-testid="flow-node-wait"
>
  <Handle type="target" position={Position.Top} />
  <p class="flex items-center gap-1.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
    <Clock class="size-3.5 text-amber-600 dark:text-amber-400" />{m.email_flow_wait()}
  </p>
  <p class="mt-0.5 text-sm font-medium">{d.amount ?? 1} {UNIT[d.unit ?? 'hours']()}</p>
  <Handle type="source" position={Position.Bottom} />
</div>
