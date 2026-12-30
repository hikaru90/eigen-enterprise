<script lang="ts">
  import Sparkles from '@lucide/svelte/icons/sparkles'
  import X from '@lucide/svelte/icons/x'
  import { untrack } from 'svelte'
  import { Button } from '$lib/components/ui/button'
  import { Checkbox } from '$lib/components/ui/checkbox'
  import { Input } from '$lib/components/ui/input'
  import { NativeSelect } from '$lib/components/ui/native-select'
  import { Textarea } from '$lib/components/ui/textarea'
  import { Heading, Text } from '$lib/components/ui/typography'
  import { m } from '$lib/paraglide/messages.js'
  import { brandColorOptions, orderColorOptions } from '../../../core-modules/email/platform/templates/owl/colors'
  import type { OwlSlot } from '../../../core-modules/email/platform/templates/owl/format'
  import type { OwlDoc } from '../../../core-modules/email/platform/templates/owl/studio'
  import {
    enumOptions,
    isColorStyleProp,
    nextStylePropertyToAdd,
    stylePropertyOptions,
    styleRowKind,
    suggestedAttributes,
    type InspectorPatch,
    type InspectorSnapshot,
  } from '../../../core-modules/email/platform/templates/owl/studio-client'
  import { tokenRefs } from '../../../core-modules/email/platform/templates/owl/token-refs'
  import AssetPicker, { type OwlStudioAsset } from './asset-picker.svelte'
  import StyleColorCombobox from './style-color-combobox.svelte'
  import StylePropertyCombobox from './style-property-combobox.svelte'

  /**
   * "Styles and HTML": everything about one element of the email by hand (its text, styles, attributes and source,
   * the way up to what it sits in) and the section's content fields one by one. Most people never open it; what the
   * editor does by clicking and typing is the same change. The studio owns the email; this says what to change.
   */
  let {
    read,
    slots,
    doc,
    brandTokens,
    assets,
    canUpload,
    part = null,
    onpatch,
    onslot,
    onselect,
    onhover,
    onuploaded,
    onclearbackgrounds,
    onai,
  }: {
    /** The selected element as it is now; null when a whole section is selected. */
    read: () => InspectorSnapshot | null
    slots: OwlSlot[]
    doc: OwlDoc
    brandTokens: Record<string, string>
    assets: OwlStudioAsset[]
    canUpload: boolean
    /** The two surfaces around the sections. */
    part?: 'container' | 'backdrop' | null
    onpatch: (owlId: string, patch: InspectorPatch) => void
    onslot: (owlId: string, value: string | boolean | null) => void
    onselect: (owlId: string) => void
    onhover: (owlId: string | null) => void
    onuploaded: (asset: OwlStudioAsset) => void
    onclearbackgrounds: () => void
    onai?: (owlId: string, tag: string) => void
  } = $props()

  const isText = (s: InspectorSnapshot) => Boolean(s.slotName) && (!s.slotType || s.slotType === 'text')
  function textOf(s: InspectorSnapshot): string {
    if (!isText(s)) return s.textContent
    const value = doc.slotValues[s.owlId] ?? doc.slotValues[s.slotName!]
    return typeof value === 'string' ? value : s.textContent
  }

  let snap = $state.raw<InspectorSnapshot | null>(untrack(() => read()))
  let styleRows = $state(untrack(() => (snap?.styleRows ?? []).map((r) => ({ ...r }))))
  let attrRows = $state(untrack(() => (snap?.attrRows ?? []).map((r) => ({ ...r }))))
  let text = $state(untrack(() => (snap ? textOf(snap) : '')))
  let source = $state(untrack(() => snap?.rawHtml ?? ''))

  /** Reads the element again after it changed (here or in the email). */
  export function refresh() {
    snap = read()
    styleRows = (snap?.styleRows ?? []).map((r) => ({ ...r }))
    attrRows = (snap?.attrRows ?? []).map((r) => ({ ...r }))
    text = snap ? textOf(snap) : ''
    source = snap?.rawHtml ?? ''
  }

  const colors = $derived(brandColorOptions(brandTokens))
  const properties = stylePropertyOptions()
  const tokens = $derived(snap ? tokenRefs(snap.tokenRef).map(([p, n]) => `${p}: ${n}`) : [])

  /** The brand value a new colour style starts from. */
  function firstValue(prop: string): string {
    const p = prop.trim().toLowerCase()
    if (p === 'color') return brandTokens.foreground ?? ''
    if (p === 'background-color') return brandTokens.surface ?? ''
    if (p === 'border-color' || p === 'outline-color') return brandTokens.border ?? ''
    return ''
  }
  const patch = (p: InspectorPatch) => snap && onpatch(snap.owlId, p)
  const applyStyles = () => patch({ styleRows })
  const applyAttributes = () => patch({ attrRows })
  function applyText() {
    if (!snap) return
    if (isText(snap)) onslot(snap.owlId, text)
    else patch({ textContent: text })
  }
  function addStyle() {
    const prop = nextStylePropertyToAdd(styleRows)
    styleRows = [...styleRows, { prop, value: firstValue(prop) }]
  }
  function addAttribute() {
    const name = suggestedAttributes(snap?.tag ?? 'td').find((a) => !attrRows.some((r) => r.name === a))
    attrRows = [...attrRows, { name: name ?? '', value: '' }]
  }
  const slotValue = (s: OwlSlot) => doc.slotValues[s.owlId] ?? doc.slotValues[s.name]
</script>

<div class="flex flex-col gap-5" data-testid="owl-inspector">
  {#if snap}
    {@const el = snap}
    {#if part === 'container'}
      <div class="flex flex-col items-start gap-1.5">
        <Text as="p" size="small" tone="muted">{m.email_owl_container_help()}</Text>
        <Button variant="outline" size="xs" title={m.email_owl_clear_section_bg_help()} onclick={onclearbackgrounds}>{m.email_owl_clear_section_bg()}</Button>
      </div>
    {:else if part === 'backdrop'}
      <Text as="p" size="small" tone="muted">{m.email_owl_backdrop_help()}</Text>
    {/if}
    {#if tokens.length > 0}
      <Text as="p" size="small" tone="muted" data-testid="owl-brand-tokens">{m.email_owl_brand_token_help({ tokens: tokens.join(', ') })}</Text>
    {/if}
    {#if el.breadcrumbs.length > 0 && part !== 'container'}
      <nav class="-ml-2 flex flex-wrap items-center gap-0.5" aria-label={m.email_owl_element()}>
        {#each el.breadcrumbs as crumb, i (crumb.owlId)}
          {#if i > 0}<Text size="mono" tone="muted" aria-hidden="true">/</Text>{/if}
          <Button
            variant={crumb.owlId === el.owlId ? 'secondary' : 'ghost'}
            size="xs"
            onpointerenter={() => onhover(crumb.owlId)}
            onpointerleave={() => onhover(null)}
            onfocus={() => onhover(crumb.owlId)}
            onblur={() => onhover(null)}
            onclick={() => onselect(crumb.owlId)}>{crumb.tag}</Button
          >
        {/each}
      </nav>
    {/if}
    {#if onai}
      <Button variant="outline" size="xs" class="self-start" onclick={() => onai(el.owlId, el.tag)} data-testid="owl-ai-element"><Sparkles />{m.email_ai_open_element()}</Button>
    {/if}

    <div class="flex flex-col gap-1.5">
      <Heading level={3}>{m.email_owl_content()}</Heading>
      <Textarea rows={2} bind:value={text} placeholder={m.email_owl_text_placeholder()} aria-label={m.email_owl_content()} onchange={applyText} data-testid="owl-content" />
      {#if isText(el)}<Text as="p" size="small" tone="muted">{m.email_owl_markdown_hint()}</Text>{/if}
    </div>

    <div class="flex flex-col items-start gap-1.5">
      <Heading level={3}>{m.email_owl_styles()}</Heading>
      {#each styleRows as row, index (index)}
        {@const kind = styleRowKind(row.prop)}
        <div class="flex w-full flex-wrap items-center gap-1">
          <StylePropertyCombobox
            bind:value={row.prop}
            options={properties}
            onchange={() => {
              if (isColorStyleProp(row.prop)) row.value = firstValue(row.prop)
              applyStyles()
            }}
          />
          {#if kind === 'color'}
            <StyleColorCombobox bind:value={row.value} options={orderColorOptions(colors, firstValue(row.prop))} fallback={firstValue(row.prop)} onchange={applyStyles} />
          {:else if kind === 'enum'}
            <NativeSelect bind:value={row.value} onchange={applyStyles} aria-label={row.prop} containerClass="flex-1">
              {#each enumOptions(row.prop) as opt (opt)}<option value={opt}>{opt}</option>{/each}
            </NativeSelect>
          {:else}
            <Input bind:value={row.value} onchange={applyStyles} aria-label={row.prop} class="flex-1 font-mono" dictation={false} />
          {/if}
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={m.email_owl_remove_row()}
            title={m.email_owl_remove_row()}
            onclick={() => {
              styleRows = styleRows.filter((_, j) => j !== index)
              applyStyles()
            }}><X /></Button
          >
        </div>
      {/each}
      <Button size="xs" variant="outline" onclick={addStyle}>{m.email_owl_add_property()}</Button>
    </div>

    <div class="flex flex-col items-start gap-1.5">
      <Heading level={3}>{m.email_owl_attributes()}</Heading>
      {#each attrRows as row, index (index)}
        <div class="flex w-full items-center gap-1">
          <Input bind:value={row.name} onchange={applyAttributes} aria-label={m.email_owl_attribute_name()} class="w-20 shrink-0 font-mono" dictation={false} />
          <Input bind:value={row.value} onchange={applyAttributes} aria-label={m.email_owl_attribute_value()} class="flex-1 font-mono" dictation={false} />
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={m.email_owl_remove_row()}
            title={m.email_owl_remove_row()}
            onclick={() => {
              attrRows = attrRows.filter((_, j) => j !== index)
              applyAttributes()
            }}><X /></Button
          >
        </div>
      {/each}
      <Button size="xs" variant="outline" onclick={addAttribute}>{m.email_owl_add_attribute()}</Button>
    </div>

    <div class="flex flex-col items-start gap-1.5">
      <Heading level={3}>{m.email_owl_html_source()}</Heading>
      <Textarea
        rows={6}
        bind:value={source}
        spellcheck="false"
        aria-label={m.email_owl_html_source()}
        dictation={false}
        class="field-sizing-fixed font-mono"
        onkeydown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.preventDefault()
            patch({ rawHtml: source })
          }
        }}
      />
      <Button size="xs" variant="outline" title={m.email_owl_apply_shortcut()} onclick={() => patch({ rawHtml: source })}>{m.email_owl_apply()}</Button>
    </div>
  {:else if slots.length === 0}
    <Text as="p" size="small" tone="muted">{m.email_owl_no_slots_hint()}</Text>
  {/if}

  {#if slots.length > 0}
    <div class="flex flex-col gap-4" data-testid="owl-slots">
      <Heading level={3}>{m.email_owl_content_slots()}</Heading>
      {#each slots as slot (slot.owlId)}
        {@const value = slotValue(slot)}
        {@const id = `owl-slot-${slot.owlId}`}
        <div class="flex flex-col gap-1.5">
          <div class="flex items-center justify-between gap-2">
            <label class="type-small min-w-0 truncate" for={id}>{slot.label ?? slot.name}</label>
            <Button variant="ghost" size="xs" onclick={() => onselect(slot.owlId)}>{m.email_owl_select_element()}</Button>
          </div>
          {#if slot.type === 'text'}
            <Textarea {id} rows={2} value={typeof value === 'string' ? value : ''} oninput={(e) => onslot(slot.owlId, e.currentTarget.value)} data-testid={`owl-slot-${slot.name}`} />
          {:else if slot.type === 'url'}
            <Input {id} type="url" value={typeof value === 'string' ? value : ''} placeholder="https://" oninput={(e) => onslot(slot.owlId, e.currentTarget.value)} data-testid={`owl-slot-${slot.name}`} />
          {:else if slot.type === 'image'}
            <AssetPicker
              value={typeof value === 'string' ? value : ''}
              {assets}
              kind={slot.name.startsWith('logo') ? 'logo' : 'image'}
              {canUpload}
              onpick={(src) => onslot(slot.owlId, src)}
              {onuploaded}
              testid={`owl-slot-${slot.name}`}
            />
          {:else if slot.type === 'color'}
            <StyleColorCombobox value={typeof value === 'string' ? value : ''} options={colors} fallback={brandTokens.primary ?? ''} onchange={(next) => onslot(slot.owlId, next)} />
          {:else if slot.type === 'boolean'}
            <label class="type-body flex items-center gap-2">
              <Checkbox {id} checked={value !== false} onCheckedChange={(on) => onslot(slot.owlId, on ? null : false)} />
              {m.email_owl_show_block()}
            </label>
          {/if}
        </div>
      {/each}
    </div>
  {/if}
</div>
