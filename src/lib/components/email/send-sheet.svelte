<script lang="ts">
  import Check from '@lucide/svelte/icons/check'
  import CircleAlert from '@lucide/svelte/icons/circle-alert'
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert'
  import { onMount, untrack } from 'svelte'
  import { deserialize } from '$app/forms'
  import { goto } from '$app/navigation'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import PillTabs from '$lib/components/page/pill-tabs.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Checkbox } from '$lib/components/ui/checkbox'
  import * as Dialog from '$lib/components/ui/dialog'
  import { Input } from '$lib/components/ui/input'
  import { NativeSelect } from '$lib/components/ui/native-select'
  import { Skeleton } from '$lib/components/ui/skeleton'
  import { Text } from '$lib/components/ui/typography'
  import { shownErrorOf, type ShownError } from '$lib/errors/agent-report'
  import { getLocale } from '$lib/paraglide/runtime.js'
  import { m } from '$lib/paraglide/messages.js'
  import type { SendCheck, SendCheckItem } from '../../core-modules/email/platform/campaigns/send-check'
  import MailThumb from './mail-thumb.svelte'

  /**
   * "Send…" in the editor: to which lists, when, what is still missing, and how it looks in the inbox. The email is
   * saved before this opens; sending makes the campaign and goes to its page, where the results are.
   */
  let {
    templateId,
    lists,
    senders,
    companyName,
    subject,
    preheader,
    html,
    onshow,
    onclose,
  }: {
    templateId: string
    lists: Array<{ id: string; name: string; subscribed: number }>
    senders: Array<{ address: string; name: string | null; isDefault: boolean }>
    companyName: string
    subject: string
    preheader: string
    /** The rendered email. */
    html: string
    /** Goes to a place in the email that still needs something. */
    onshow: (at: SendCheckItem['at'][number]) => void
    onclose: () => void
  } = $props()

  type When = 'now' | 'tomorrow' | 'pick'
  let to = $state<string[]>(untrack(() => (lists.length === 1 ? [lists[0]!.id] : [])))
  let from = $state(untrack(() => senders.find((s) => s.isDefault)?.address ?? senders[0]?.address ?? ''))
  let when = $state<When>('now')
  let picked = $state('')
  let check = $state.raw<SendCheck | null>(null)
  let checking = $state(true)
  let busy = $state(false)
  let failure = $state<ShownError | null>(null)

  const base = $derived(resolve(`/m/email/marketing/emails/${templateId}`))
  const sender = $derived(senders.find((s) => s.address === from) ?? null)
  const senderName = $derived(sender?.name || companyName || from)
  const people = $derived(check?.audience ?? 0)

  /** 9:00 tomorrow where the person sits. */
  function tomorrow(): Date {
    const now = new Date()
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9)
  }
  const at = $derived(when === 'now' ? null : when === 'tomorrow' ? tomorrow() : picked ? new Date(picked) : null)
  const past = $derived(when === 'pick' && at !== null && at.getTime() < Date.now())
  const spoken = (d: Date) => d.toLocaleString(getLocale(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  const canSend = $derived(check !== null && !checking && check.ready && !busy && !past && (when !== 'pick' || at !== null))
  const count = (n: number) => n.toLocaleString(getLocale())

  let seq = 0
  async function look() {
    const mine = ++seq
    checking = true
    failure = null
    const query = [...to.map((id) => `list=${encodeURIComponent(id)}`), ...(from ? [`from=${encodeURIComponent(from)}`] : [])].join('&')
    try {
      const res = await fetch(`${base}/send-check?${query}`)
      const out = (await res.json().catch(() => null)) as SendCheck | { error?: string } | null
      if (mine !== seq) return
      const wrong = shownErrorOf(out)
      if (!res.ok || !out || wrong || !('items' in out)) failure = wrong ?? { error: m.email_send_check_failed(), agent: null }
      else check = out
    } catch {
      if (mine === seq) failure = { error: m.email_send_check_failed(), agent: null }
    } finally {
      if (mine === seq) checking = false
    }
  }
  onMount(() => void look())

  function choose(id: string, on: boolean) {
    to = on ? [...to, id] : to.filter((x) => x !== id)
    void look()
  }

  async function send() {
    if (!canSend) return
    busy = true
    failure = null
    const body = new FormData()
    for (const id of to) body.append('listIds', id)
    if (from) body.append('from', from)
    if (at) body.append('at', at.toISOString())
    try {
      const res = await fetch(`${base}?/send`, { method: 'POST', body, headers: { accept: 'application/json', 'x-sveltekit-action': 'true' } })
      const result = deserialize(await res.text())
      if (result.type === 'redirect') {
        // eslint-disable-next-line svelte/no-navigation-without-resolve -- the server's own redirect
        await goto(result.location, { invalidateAll: true })
        return
      }
      failure = (result.type === 'failure' ? shownErrorOf(result.data) : null) ?? { error: m.email_send_failed(), agent: null }
    } catch {
      failure = { error: m.email_send_failed(), agent: null }
    }
    busy = false
  }
</script>

<Dialog.Root
  open={true}
  onOpenChange={(open) => {
    if (!open && !busy) onclose()
  }}
>
  <Dialog.Content class="@container max-h-[90dvh] max-w-4xl grid-cols-[minmax(0,1fr)] overflow-y-auto" data-testid="email-send-sheet">
    <div class="grid gap-8 @3xl:grid-cols-[minmax(0,1fr)_260px]">
      <div class="flex min-w-0 flex-col gap-6">
        <Dialog.Header>
          <Dialog.Title><span class="truncate">{m.email_send_title({ subject })}</span></Dialog.Title>
        </Dialog.Header>

        <fieldset class="flex min-w-0 flex-col gap-2">
          <legend class="contents"><Text size="small" tone="muted">{m.email_send_to()}</Text></legend>
          {#if lists.length === 0}
            <Text as="p">{m.email_send_no_lists()}</Text>
            <Button variant="outline" class="self-start" href="/m/email/marketing/lists">{m.email_send_open_lists()}</Button>
          {:else}
            <div class="flex max-h-60 flex-col gap-2 overflow-y-auto p-0.5">
              {#each lists as list (list.id)}
                <label class="type-body flex min-h-11 cursor-pointer items-center gap-3 rounded-(--button-radius) bg-card px-3.5 shadow-(--field-shadow)">
                  <Checkbox checked={to.includes(list.id)} disabled={busy} onCheckedChange={(on) => choose(list.id, on === true)} data-testid={`email-send-list-${list.id}`} />
                  <span class="min-w-0 flex-1 truncate">{list.name}</span>
                  <Text size="small" tone="muted">{list.subscribed === 1 ? m.email_send_people_one() : m.email_send_people_other({ count: count(list.subscribed) })}</Text>
                </label>
              {/each}
            </div>
          {/if}
        </fieldset>

        {#if senders.length > 1}
          <label class="flex flex-col gap-2">
            <Text size="small" tone="muted">{m.email_send_from()}</Text>
            <NativeSelect bind:value={from} disabled={busy} onchange={() => void look()} data-testid="email-send-from">
              {#each senders as s (s.address)}<option value={s.address}>{s.name ? `${s.name} <${s.address}>` : s.address}</option>{/each}
            </NativeSelect>
          </label>
        {/if}

        <div class="flex flex-col items-start gap-2">
          <Text size="small" tone="muted">{m.email_send_when()}</Text>
          <div class="flex flex-wrap items-center gap-2">
            <PillTabs
              tabs={[
                { id: 'now' as const, label: m.email_send_now(), disabled: busy },
                { id: 'tomorrow' as const, label: m.email_send_tomorrow(), disabled: busy },
                { id: 'pick' as const, label: m.email_send_pick(), disabled: busy },
              ]}
              current={when}
              role="radiogroup"
              label={m.email_send_when()}
              onselect={(next) => (when = next)}
            />
            {#if when === 'pick'}
              <Input type="datetime-local" bind:value={picked} disabled={busy} aria-label={m.email_send_pick()} containerClass="w-56" data-testid="email-send-at" />
            {/if}
          </div>
          {#if past}<Text as="p" size="small" tone="destructive" role="alert">{m.email_send_past()}</Text>{/if}
        </div>

        <div class="flex min-h-48 flex-col gap-2" aria-busy={checking} data-testid="email-send-checks">
          <Text size="small" tone="muted">{m.email_send_checked()}</Text>
          {#if check}
            <ul class="flex flex-col gap-1.5 transition-opacity {checking ? 'opacity-60' : ''}">
              {#each check.items as item (item.key)}
                <li class="type-body flex items-center gap-2.5" data-state={item.state} data-testid={`email-send-check-${item.key}`}>
                  {#if item.state === 'ok'}<Check class="size-4 shrink-0 text-success" aria-hidden="true" />
                  {:else if item.state === 'warn'}<TriangleAlert class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  {:else}<CircleAlert class="size-4 shrink-0 text-destructive" aria-hidden="true" />{/if}
                  <span class="min-w-0 flex-1">{item.text}</span>
                  {#if item.at[0]}
                    {@const place = item.at[0]}
                    <Button variant="outline" size="xs" onclick={() => onshow(place)}>{m.email_send_show()}</Button>
                  {/if}
                </li>
              {/each}
            </ul>
          {:else if checking}
            {#each [0, 1, 2, 3, 4, 5] as i (i)}<Skeleton class="h-5 w-2/3" />{/each}
          {/if}
        </div>
        {#if failure}<ErrorNotice {...failure} testid="email-send-error" />{/if}
      </div>

      <div class="flex min-w-0 flex-col gap-3">
        <Text size="small" tone="muted">{m.email_send_inbox()}</Text>
        <div class="flex flex-col gap-0.5 rounded-xl bg-card px-4 py-3 shadow-(--field-shadow)" data-testid="email-send-inbox">
          <span class="type-label truncate">{senderName}</span>
          <span class="type-body truncate">{subject}</span>
          <Text size="small" tone="muted" truncate>{preheader || m.email_inbox_no_preview()}</Text>
        </div>
        <MailThumb {html} width={390} ratio="4/5" class="rounded-xl shadow-(--field-shadow)" />
      </div>
    </div>

    <Dialog.Footer>
      <Button variant="outline" disabled={busy} onclick={onclose}>{m.email_send_back()}</Button>
      <Button disabled={!canSend} onclick={() => void send()} data-testid="email-send-confirm">
        {#if busy}{m.email_send_busy()}
        {:else if people === 0}{m.email_send_pick_list()}
        {:else if at && !past}{people === 1 ? m.email_send_at_one({ when: spoken(at) }) : m.email_send_at_other({ count: count(people), when: spoken(at) })}
        {:else}{people === 1 ? m.email_send_go_one() : m.email_send_go_other({ count: count(people) })}{/if}
      </Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>
