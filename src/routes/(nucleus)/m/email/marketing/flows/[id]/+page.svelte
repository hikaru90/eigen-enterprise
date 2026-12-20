<script lang="ts">
  import type { PageProps } from './$types'
  import { Background, Controls, MiniMap, SvelteFlow, type Connection, type Edge, type Node } from '@xyflow/svelte'
  import '@xyflow/svelte/dist/style.css'
  import { untrack } from 'svelte'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import { connect, fromCanvas, newNode, toCanvas, type Graph } from '$lib/components/email/flow/canvas-graph'
  import { setFlowCanvasLabels } from '$lib/components/email/flow/context'
  import { flowNodeTypes } from '$lib/components/email/flow/node-types'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { Label } from '$lib/components/ui/label'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import { docTitle } from '$lib/shell/title'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * Owlery's flow editor: the flow as a canvas (Svelte Flow) — the trigger,
   * then send-email, wait and end nodes joined by edges; a node's settings in
   * the side panel. Saved through ?/save (tool email.flow_update) as the graph.
   */
  let { data, form }: PageProps = $props()
  const initial = untrack(() => data.flow)
  let name = $state(initial.name)
  let listId = $state(initial.triggerListId ?? '')
  const start = toCanvas(initial.graph as Graph)
  let nodes = $state.raw<Node[]>(start.nodes)
  let edges = $state.raw<Edge[]>(start.edges)
  let selectedId = $state<string | null>(null)
  let busy = $state(false)
  const isAdmin = $derived(data.email.isAdmin)
  const graphJson = $derived(JSON.stringify(fromCanvas(nodes, edges)))
  const selected = $derived(nodes.find((n) => n.id === selectedId) ?? null)

  const templateNames = $derived(new Map(data.templates.map((t) => [t.id, t.name])))
  setFlowCanvasLabels({
    templateName: (id) => templateNames.get(id) ?? null,
    listName: () => data.lists.find((l) => l.id === listId)?.name ?? null,
  })

  function add(type: 'sendEmail' | 'wait' | 'end') {
    const n = newNode(nodes, type, data.templates[0]?.id ?? null)
    nodes = [...nodes, n]
    selectedId = n.id
  }

  function onconnect(c: Connection) {
    edges = connect(edges, c)
  }

  function setData(key: string, value: unknown) {
    if (!selectedId) return
    nodes = nodes.map((n) => (n.id === selectedId ? { ...n, data: { ...n.data, [key]: value } } : n))
  }

  function removeSelected() {
    if (!selected || selected.type === 'trigger') return
    const id = selected.id
    nodes = nodes.filter((n) => n.id !== id)
    edges = edges.filter((e) => e.source !== id && e.target !== id)
    selectedId = null
  }

  const feedback = (action: string) =>
    form && form.action === action ? (form as { ok?: boolean; error?: string }) : null
  const statusError = $derived(shownErrorOf(feedback('status')))
  const saveError = $derived(shownErrorOf(feedback('save')))
  const STATUS: Record<string, () => string> = {
    draft: m.email_flow_status_draft_long,
    active: m.email_flow_status_active,
    paused: m.coworkers_rhythm_paused,
  }
  const EVENT: Record<string, () => string> = {
    entered: m.email_flow_event_entered,
    email_sent: m.email_flow_event_email_sent,
    waiting: m.email_flow_event_waiting,
    completed: m.email_flow_event_completed,
    exited: m.email_flow_event_exited,
    error: m.email_flow_event_error,
  }
  const NODE: Record<string, () => string> = {
    trigger: m.email_flow_node_trigger,
    sendEmail: m.email_flow_node_send,
    wait: m.email_flow_wait,
    end: m.email_flow_node_end,
  }
  const when = (iso: string) =>
    new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  const nodeLabel = (id: string | null): string | null => {
    if (!id) return null
    const n = nodes.find((x) => x.id === id)
    if (!n) return null
    if (n.type === 'sendEmail') return `${NODE.sendEmail!()} “${templateNames.get(String(n.data.templateId)) ?? '?'}”`
    if (n.type === 'wait') return `${NODE.wait!()} ${n.data.amount} ${String(n.data.unit)}`
    return NODE[n.type ?? '']?.() ?? null
  }
  function detailText(d: Record<string, unknown> | null): string {
    if (!d) return ''
    if (typeof d.until === 'string') return m.email_flow_until({ when: when(d.until) })
    if (typeof d.message === 'string') return d.message
    if (typeof d.reason === 'string') return d.reason
    return ''
  }
  const selectClass = 'h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm'
</script>

<svelte:head><title>{docTitle(m.email_flows_title(), m.wish_area_email())}</title></svelte:head>

<div class="mt-8">
  <a
    class="text-[13px] text-muted-foreground hover:text-foreground"
    href={resolve('/m/email/marketing/flows')}>{m.email_flow_back()}</a
  >
  <div class="mt-2 flex flex-wrap items-center gap-3">
    <h2 class="text-base font-semibold tracking-tight">{data.flow.name}</h2>
    <span
      class="rounded-full border border-border px-2 py-0.5 text-xs font-medium"
      data-testid="flow-status">{STATUS[data.flow.status]?.()}</span
    >
    {#if isAdmin}
      <form method="POST" action="?/status" use:enhance>
        {#if data.flow.status === 'active'}
          <input type="hidden" name="status" value="paused" />
          <Button type="submit" size="sm" variant="outline" data-testid="flow-pause">{m.coworkers_rhythm_pause()}</Button>
        {:else}
          <input type="hidden" name="status" value="active" />
          <Button type="submit" size="sm" data-testid="flow-activate"
            >{data.flow.status === 'paused' ? m.coworkers_rhythm_resume() : m.email_flow_start()}</Button
          >
        {/if}
      </form>
    {/if}
  </div>
  {#if statusError}<ErrorNotice {...statusError} class="mt-2" />{/if}
</div>

<form
  method="POST"
  action="?/save"
  class="mt-6 flex flex-col gap-4"
  data-testid="flow-editor"
  use:enhance={() => {
    busy = true
    return async ({ update }) => {
      await update({ reset: false })
      busy = false
    }
  }}
>
  <input type="hidden" name="graph" value={graphJson} />
  <div class="flex flex-wrap items-end gap-3">
    <div class="grid min-w-56 gap-1.5">
      <Label for="flow-name">{m.coworkers_field_name()}</Label>
      <Input id="flow-name" name="name" bind:value={name} required disabled={!isAdmin} />
    </div>
    <div class="grid min-w-56 gap-1.5">
      <Label for="flow-list">{m.email_flow_when_joins()}</Label>
      <select id="flow-list" name="listId" bind:value={listId} disabled={!isAdmin} class={selectClass}>
        <option value="">{m.email_flow_choose_list()}</option>
        {#each data.lists as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
      </select>
    </div>
    {#if isAdmin}
      <div class="flex items-center gap-2">
        <Button type="submit" disabled={busy} data-testid="flow-save">{m.graph_save()}</Button>
        <Button
          type="submit"
          formaction="?/delete"
          variant="ghost"
          class="text-destructive"
          onclick={(e) => {
            if (!confirm(m.email_flow_delete_confirm({ name }))) e.preventDefault()
          }}>{m.graph_delete()}</Button
        >
      </div>
    {/if}
  </div>
  {#if feedback('save')?.ok}<p class="text-sm" role="status" data-testid="flow-saved">{m.email_saved()}</p>{/if}
  {#if saveError}<ErrorNotice {...saveError} />{/if}

  <div class="grid gap-3 @3xl:grid-cols-[minmax(0,1fr)_18rem]">
    <div class="relative h-[32rem] overflow-hidden rounded-lg border border-border bg-background" data-testid="flow-canvas">
      {#if isAdmin}
        <div class="absolute top-2 left-2 z-10 flex flex-wrap gap-1">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onclick={() => add('sendEmail')}
            disabled={data.templates.length === 0}
            data-testid="flow-add-send">{m.email_flow_add_send()}</Button
          >
          <Button type="button" size="sm" variant="outline" onclick={() => add('wait')} data-testid="flow-add-wait"
            >{m.email_flow_add_wait()}</Button
          >
          <Button type="button" size="sm" variant="outline" onclick={() => add('end')} data-testid="flow-add-end"
            >{m.email_flow_add_end()}</Button
          >
        </div>
      {/if}
      <SvelteFlow
        bind:nodes
        bind:edges
        nodeTypes={flowNodeTypes}
        colorMode="system"
        fitView
        nodesDraggable={isAdmin}
        nodesConnectable={isAdmin}
        elementsSelectable={isAdmin}
        deleteKey={isAdmin ? 'Backspace' : null}
        {onconnect}
        onnodeclick={({ node }) => (selectedId = node.id)}
        onpaneclick={() => (selectedId = null)}
        ondelete={({ nodes: gone }) => {
          if (gone.some((n) => n.id === selectedId)) selectedId = null
        }}
      >
        <Background />
        <Controls showLock={false} />
        <MiniMap />
      </SvelteFlow>
    </div>

    <aside class="rounded-lg border border-border px-4 py-3" data-testid="flow-node-panel">
      {#if selected}
        <h3 class="text-sm font-medium">{NODE[selected.type ?? '']?.()}</h3>
        {#if selected.type === 'sendEmail'}
          <div class="mt-3 grid gap-3">
            <div class="grid gap-1.5">
              <Label for="node-template">{m.email_source_template()}</Label>
              <select
                id="node-template"
                class={selectClass}
                value={String(selected.data.templateId ?? '')}
                onchange={(e) => setData('templateId', e.currentTarget.value)}
                disabled={!isAdmin}
              >
                {#each data.templates as t (t.id)}<option value={t.id}>{t.name}</option>{/each}
              </select>
            </div>
            <div class="grid gap-1.5">
              <Label for="node-from">{m.email_flow_sender()}</Label>
              <select
                id="node-from"
                class={selectClass}
                value={String(selected.data.from ?? '')}
                onchange={(e) => setData('from', e.currentTarget.value)}
                disabled={!isAdmin}
              >
                <option value="">{m.email_flow_default_sender()}</option>
                {#each data.senders as s (s)}<option value={s}>{s}</option>{/each}
              </select>
            </div>
            <div class="grid gap-1.5">
              <Label for="node-subject">{m.email_flow_subject_override()}</Label>
              <Input
                id="node-subject"
                value={String(selected.data.subject ?? '')}
                oninput={(e) => setData('subject', e.currentTarget.value)}
                placeholder={m.email_flow_subject_placeholder()}
                disabled={!isAdmin}
              />
            </div>
          </div>
        {:else if selected.type === 'wait'}
          <div class="mt-3 grid grid-cols-2 gap-3">
            <div class="grid gap-1.5">
              <Label for="node-amount">{m.email_flow_how_long()}</Label>
              <Input
                id="node-amount"
                type="number"
                min="1"
                max="365"
                value={String(selected.data.amount ?? 1)}
                oninput={(e) => setData('amount', Number(e.currentTarget.value) || 1)}
                disabled={!isAdmin}
              />
            </div>
            <div class="grid gap-1.5">
              <Label for="node-unit">{m.email_flow_unit()}</Label>
              <select
                id="node-unit"
                class={selectClass}
                value={String(selected.data.unit ?? 'days')}
                onchange={(e) => setData('unit', e.currentTarget.value)}
                disabled={!isAdmin}
              >
                <option value="minutes">{m.email_flow_unit_minutes()}</option>
                <option value="hours">{m.email_flow_unit_hours()}</option>
                <option value="days">{m.email_flow_unit_days()}</option>
              </select>
            </div>
          </div>
        {:else if selected.type === 'trigger'}
          <p class="mt-2 text-sm text-muted-foreground">{m.email_flow_trigger_hint()}</p>
        {:else}
          <p class="mt-2 text-sm text-muted-foreground">{m.email_flow_end_hint()}</p>
        {/if}
        {#if isAdmin && selected.type !== 'trigger'}
          <Button type="button" variant="ghost" size="sm" class="mt-4 text-destructive" onclick={removeSelected} data-testid="flow-node-remove"
            >{m.email_flow_remove_step()}</Button
          >
        {/if}
      {:else}
        <p class="text-sm text-muted-foreground">{m.email_flow_select_node()}</p>
      {/if}
      {#if data.templates.length === 0 && isAdmin}
        <p class="mt-4 text-xs text-muted-foreground">
          {m.email_flow_need_template()} <a class="underline underline-offset-4" href={resolve('/m/email/marketing/emails')}
            >{m.email_flow_create_template_link()}</a
          > {m.email_mailboxes_first()}
        </p>
      {/if}
    </aside>
  </div>
</form>

<div class="mt-8 grid gap-8 @5xl:grid-cols-2">
  <section aria-labelledby="people-heading">
    <h3 id="people-heading" class="text-sm font-medium">{m.email_flow_people()}</h3>
    {#if data.enrollments.length === 0}
      <p class="mt-2 text-sm text-muted-foreground">{m.email_flow_people_empty()}</p>
    {:else}
      <ul class="mt-2 divide-y divide-border rounded-lg border border-border" data-testid="flow-enrollments">
        {#each data.enrollments as e (e.id)}
          <li class="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 text-sm">
            <span class="min-w-0 flex-1 truncate">{e.email}</span>
            <span class="text-xs text-muted-foreground" data-testid="enrollment-state">
              {e.status === 'completed'
                ? m.email_flow_event_completed()
                : e.status === 'exited'
                  ? m.email_flow_event_exited()
                  : e.waitUntil
                    ? m.email_flow_waiting_until({ when: when(e.waitUntil) })
                    : m.email_flow_at_node({ node: nodeLabel(e.nodeId) ?? '—' })}
            </span>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
  <section aria-labelledby="log-heading">
    <h3 id="log-heading" class="text-sm font-medium">{m.email_log_what_happened()}</h3>
    {#if data.log.length === 0}
      <p class="mt-2 text-sm text-muted-foreground">{m.email_nothing_yet()}</p>
    {:else}
      <ol class="mt-2 flex flex-col gap-2 text-sm" data-testid="flow-log">
        {#each data.log as l (l.id)}
          <li class="flex flex-wrap gap-x-2" data-testid={`flow-log-${l.event}`}>
            <span class="w-36 shrink-0 text-xs text-muted-foreground">{when(l.at)}</span>
            <span class={l.event === 'error' ? 'text-destructive' : ''}>{EVENT[l.event]?.() ?? l.event}</span>
            {#if nodeLabel(l.stepId)}<span class="text-muted-foreground">· {nodeLabel(l.stepId)}</span>{/if}
            {#if l.email}<span class="text-muted-foreground">· {l.email}</span>{/if}
            {#if detailText(l.detail)}<span class="text-muted-foreground">· {detailText(l.detail)}</span>{/if}
          </li>
        {/each}
      </ol>
    {/if}
  </section>
</div>
