<script lang="ts">
  import { Handle, Position, type NodeProps } from '@xyflow/svelte'
  import Mail from '@lucide/svelte/icons/mail'
  import { m } from '$lib/paraglide/messages.js'
  import { flowCanvasLabels } from './context'

  /** Owlery's SendEmailNode: a template, an optional sender and subject. */
  let { data, selected }: NodeProps = $props()
  const labels = flowCanvasLabels()
  const d = $derived(data as { templateId?: string; from?: string; subject?: string })
</script>

<div
  class="max-w-64 min-w-48 rounded-lg border bg-card px-3 py-2 text-card-foreground shadow-xs {selected ? 'border-foreground' : 'border-border'}"
  data-testid="flow-node-send"
>
  <Handle type="target" position={Position.Top} />
  <p class="flex items-center gap-1.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
    <Mail class="size-3.5 text-sky-600 dark:text-sky-400" />{m.email_flow_node_send()}
  </p>
  <p class="mt-0.5 truncate text-sm font-medium">{(d.templateId ? labels.templateName(d.templateId) : null) ?? m.email_flow_pick_template()}</p>
  {#if d.subject}<p class="truncate text-xs text-muted-foreground">{d.subject}</p>{/if}
  {#if d.from}<p class="truncate text-xs text-muted-foreground">{m.email_flow_from()} {d.from}</p>{/if}
  <Handle type="source" position={Position.Bottom} />
</div>
