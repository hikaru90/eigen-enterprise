<script lang="ts">
  import BookmarkPlus from '@lucide/svelte/icons/bookmark-plus'
  import { Button } from '$lib/components/ui/button'
  import { Checkbox } from '$lib/components/ui/checkbox'
  import { Input } from '$lib/components/ui/input'
  import { Heading, Text } from '$lib/components/ui/typography'
  import { m } from '$lib/paraglide/messages.js'
  import type { OwlSlotValues } from '../../../core-modules/email/platform/templates/owl/format'
  import { sectionGround } from '../../../core-modules/email/platform/templates/owl/ground'
  import { sectionParts } from '../../../core-modules/email/platform/templates/owl/section-parts'
  import type { Ground } from '../../../core-modules/email/platform/templates/owl/sections'
  import { normalizeMailAssetSrc } from '../../../core-modules/email/platform/design/asset-urls'
  import AssetPicker, { type OwlStudioAsset } from './asset-picker.svelte'

  /**
   * The selected section in the words of the person writing: its background, its pictures, where its links go.
   * Texts are typed in the email itself. The studio owns the email and does what this asks.
   */
  let {
    label,
    html,
    values,
    grounds,
    brandTokens,
    assets,
    focusId = null,
    saveLabel,
    onground,
    onpicture,
    onalt,
    onlink,
    onblock,
    onuploaded,
    onsave,
  }: {
    label: string
    html: string
    values: OwlSlotValues
    grounds: Ground[]
    brandTokens: Record<string, string>
    assets: OwlStudioAsset[]
    /** The element that was clicked: its picture opens at once. */
    focusId?: string | null
    saveLabel?: string
    /** Null in the frame around the sections, which has no box of its own. */
    onground: ((ground: Ground) => void) | null
    onpicture: (owlId: string, slot: boolean, src: string) => void
    onalt: (owlId: string, alt: string) => void
    onlink: (owlId: string, slot: boolean, href: string) => void
    onblock: (owlId: string, shown: boolean) => void
    onuploaded: (asset: OwlStudioAsset) => void
    onsave?: () => void
  } = $props()

  const GROUND: Record<Ground, () => string> = {
    surface: m.email_ground_surface,
    muted: m.email_ground_muted,
    primary: m.email_ground_primary,
    accent: m.email_ground_accent,
  }
  const parts = $derived(sectionParts(html, values))
  const box = $derived(onground ? sectionGround(html) : null)
  let replacing = $state<string | null>(null)
  const open = $derived(replacing ?? (parts.pictures.some((p) => p.owlId === focusId) ? focusId : null))
</script>

<div class="flex flex-col gap-6" data-testid="owl-section-panel">
  <Heading level={3} as="h2"><span class="truncate">{label}</span></Heading>

  {#if box && onground && grounds.length > 1}
    <div class="flex flex-col gap-2" role="group" aria-label={m.email_panel_background()}>
      <Text size="small" tone="muted">{m.email_panel_background()}</Text>
      <div class="flex flex-wrap items-center gap-2.5">
        {#each grounds as g (g)}
          <Button
            variant="ghost"
            size="icon"
            class={box.ground === g ? 'ring-2 ring-foreground ring-offset-2 ring-offset-background' : ''}
            aria-label={GROUND[g]()}
            title={GROUND[g]()}
            aria-pressed={box.ground === g}
            onclick={() => onground(g)}
            data-testid={`owl-ground-${g}`}
          >
            <span class="size-full rounded-(--button-radius) shadow-(--field-shadow)" style:background-color={brandTokens[g]}></span>
          </Button>
        {/each}
      </div>
    </div>
  {/if}

  {#each parts.pictures as p, i (p.owlId)}
    <div class="flex flex-col gap-2" data-testid={`owl-picture-${i}`}>
      <Text size="small" tone="muted">{p.logo ? m.email_panel_logo() : m.email_panel_picture()}</Text>
      <div class="flex h-32 items-center justify-center overflow-hidden rounded-lg bg-muted p-3">
        <img src={normalizeMailAssetSrc(p.src)} alt={p.alt} class="max-h-full max-w-full object-contain" />
      </div>
      {#if open === p.owlId}
        <AssetPicker
          value={p.src}
          {assets}
          kind={p.logo ? 'logo' : 'image'}
          canUpload
          onpick={(src) => onpicture(p.owlId, p.slot, src)}
          {onuploaded}
          testid="owl-img-picker"
        />
      {:else}
        <Button variant="outline" class="self-start" onclick={() => (replacing = p.owlId)} data-testid={`owl-picture-replace-${i}`}>{m.email_panel_replace()}</Button>
      {/if}
      <label class="flex flex-col gap-1.5">
        <Text size="small" tone="muted">{m.email_panel_alt()}</Text>
        <Input value={p.alt} placeholder={m.email_panel_alt_placeholder()} oninput={(e) => onalt(p.owlId, e.currentTarget.value)} data-testid={`owl-alt-${i}`} />
      </label>
    </div>
  {/each}

  {#if parts.links.length > 0}
    <div class="flex flex-col gap-3">
      {#each parts.links as l, i (l.owlId)}
        <label class="flex flex-col gap-1.5">
          <Text size="small" tone="muted" truncate>{l.text ? m.email_panel_link({ text: l.text }) : m.email_panel_link_picture()}</Text>
          <Input value={l.href} inputmode="url" placeholder="https://" dictation={false} oninput={(e) => onlink(l.owlId, l.slot, e.currentTarget.value.trim())} data-testid={`owl-link-${i}`} />
        </label>
      {/each}
    </div>
  {/if}

  {#each parts.blocks as b (b.owlId)}
    <label class="type-body flex items-center gap-2">
      <Checkbox checked={b.shown} onCheckedChange={(on) => onblock(b.owlId, on === true)} />
      {b.label}
    </label>
  {/each}

  {#if onsave}
    <Button variant="outline" class="self-start" onclick={onsave} data-testid="owl-save-section"><BookmarkPlus />{saveLabel}</Button>
  {/if}
</div>
