<script lang="ts">
  import WandSparkles from '@lucide/svelte/icons/wand-sparkles'
  import { onMount } from 'svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import * as Dialog from '$lib/components/ui/dialog'
  import { Label } from '$lib/components/ui/label'
  import { Textarea } from '$lib/components/ui/textarea'
  import type { ShownError } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import { cleanSignature, MAX_SIGNATURE_CHARS, signatureBlock } from '../signature'

  /**
   * A person's mail signature for one mailbox (wish 333c71dd): what is saved, or a first version from
   * their profile; edit, see how it ends a mail, save. Opened from the inbox (New mail's neighbour) and
   * from the compose form, where `onuse` also puts it in the open mail without saving.
   * Mounted when it opens, so it always starts from what is saved.
   */
  let {
    mailboxId,
    address,
    save,
    onclose,
    onsaved,
    onuse,
    load = loadFromServer,
    generate = generateFromServer,
  }: {
    mailboxId: string
    address: string
    /** Saves the text (empty removes it); an error, or null when saved. */
    save: (mailboxId: string, text: string) => Promise<ShownError | null>
    onclose: () => void
    /** What is saved now; null = none. */
    onsaved?: (text: string | null) => void
    /** Puts the text in the open mail only. */
    onuse?: (text: string) => void
    load?: (mailboxId: string) => Promise<string | null>
    generate?: (mailboxId: string) => Promise<string>
  } = $props()

  async function read<T>(query: string): Promise<T> {
    const res = await fetch(`/m/email/inbox/signature?${query}`)
    if (!res.ok) throw new Error(m.email_signature_failed({ status: res.status }))
    return (await res.json()) as T
  }
  async function loadFromServer(id: string): Promise<string | null> {
    return (await read<{ text: string | null }>(`mailboxId=${encodeURIComponent(id)}`)).text
  }
  async function generateFromServer(id: string): Promise<string> {
    return (await read<{ text: string }>(`mailboxId=${encodeURIComponent(id)}&generate=1`)).text
  }

  let text = $state('')
  let had = $state(false)
  let busy = $state(true)
  let error = $state.raw<ShownError | null>(null)
  const shown = $derived(cleanSignature(text))

  async function run(work: () => Promise<void>) {
    busy = true
    error = null
    try {
      await work()
    } catch (err) {
      error = { error: err instanceof Error ? err.message : String(err), agent: null }
    } finally {
      busy = false
    }
  }
  async function fill() {
    const made = await generate(mailboxId)
    if (made === '') throw new Error(m.email_signature_nothing_known())
    text = made
  }
  async function keep() {
    await run(async () => {
      const failed = await save(mailboxId, text)
      if (failed) {
        error = failed
        return
      }
      onsaved?.(shown === '' ? null : shown)
      onclose()
    })
  }

  onMount(() => {
    void run(async () => {
      const saved = await load(mailboxId)
      had = saved !== null
      if (saved === null) await fill()
      else text = saved
    })
  })
</script>

<Dialog.Root open onOpenChange={(open) => !open && onclose()}>
  <Dialog.Content data-testid="signature-dialog">
    <Dialog.Header>
      <Dialog.Title>{m.email_signature()}</Dialog.Title>
      <Dialog.Description>{m.email_signature_hint({ address })}</Dialog.Description>
    </Dialog.Header>
    <div class="grid gap-4">
      {#if error}<ErrorNotice {...error} testid="signature-error" />{/if}
      <div class="grid gap-2">
        <div class="flex items-center justify-between gap-2">
          <Label for="signature-text">{m.email_signature_text()}</Label>
          <Button variant="ghost" disabled={busy} onclick={() => void run(fill)} data-testid="signature-generate"
            ><WandSparkles aria-hidden="true" />{m.email_signature_generate()}</Button
          >
        </div>
        <Textarea
          id="signature-text"
          bind:value={text}
          rows={5}
          maxlength={MAX_SIGNATURE_CHARS}
          data-testid="signature-text"
        />
      </div>
      <div class="grid gap-2">
        <p class="type-body text-muted-foreground">{m.email_signature_preview()}</p>
        <div class="max-h-48 min-h-32 overflow-y-auto rounded-lg bg-muted/50 p-4 text-sm break-words whitespace-pre-wrap" data-testid="signature-preview"
          ><span class="text-muted-foreground">{m.email_signature_preview_mail()}</span>{shown === '' ? '' : `\n\n${signatureBlock(shown)}`}</div>
      </div>
    </div>
    <Dialog.Footer>
      {#if onuse}
        <Button
          variant="outline"
          disabled={busy || shown === ''}
          onclick={() => {
            onuse(shown)
            onclose()
          }}
          data-testid="signature-use">{m.email_signature_only_here()}</Button
        >
      {:else}
        <Button variant="outline" onclick={onclose}>{m.contribute_cancel()}</Button>
      {/if}
      <Button disabled={busy || (shown === '' && !had)} onclick={() => void keep()} data-testid="signature-save"
        >{shown === '' && had ? m.email_signature_remove() : m.email_signature_save()}</Button
      >
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>
