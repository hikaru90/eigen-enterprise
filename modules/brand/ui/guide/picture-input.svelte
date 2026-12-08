<script lang="ts">
  import type { GuideState } from '../../guide/guide-state.svelte'
  import ImagePlus from '@lucide/svelte/icons/image-plus'
  import { m } from '$lib/paraglide/messages.js'
  import { pictureUrl, smallPicture } from '../../guide/picture'

  /** One picture: click to choose, click again to replace. The field keeps the stored picture's id. */
  let {
    guide,
    value,
    label,
    onchange,
    class: className = 'h-24 w-32',
  }: { guide: GuideState; value: string; label: string; onchange: (pictureId: string) => void; class?: string } = $props()

  let failed = $state(false)
  let busy = $state(false)

  async function pick(event: Event & { currentTarget: HTMLInputElement }) {
    const input = event.currentTarget
    const file = input.files?.[0]
    if (!file) return
    failed = false
    busy = true
    try {
      const small = await smallPicture(file)
      onchange(await guide.addPicture(small.mime, small.dataB64))
    } catch {
      failed = true
    } finally {
      busy = false
      input.value = ''
    }
  }
</script>

<div class="flex shrink-0 flex-col items-start gap-1">
  <label
    class="relative flex cursor-pointer items-center justify-center overflow-hidden rounded-md border border-input bg-card text-muted-foreground focus-within:ring-2 focus-within:ring-ring hover:text-foreground {busy ? 'opacity-50' : ''} {className}"
  >
    {#if value}
      <img src={pictureUrl(value)} alt={label} class="size-full object-contain" />
    {:else}
      <ImagePlus class="size-5" aria-hidden="true" />
    {/if}
    <input type="file" accept="image/*" class="absolute inset-0 cursor-pointer opacity-0" aria-label={label} disabled={busy} onchange={pick} />
  </label>
  {#if value}
    <button type="button" class="text-xs text-muted-foreground underline-offset-4 hover:underline" onclick={() => onchange('')}>{m.brand_guide_remove()}</button>
  {/if}
  {#if failed}<p class="text-xs text-destructive" role="alert">{m.brand_guide_picture_failed()}</p>{/if}
</div>
