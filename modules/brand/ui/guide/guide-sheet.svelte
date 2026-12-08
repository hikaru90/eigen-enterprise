<script lang="ts">
  import type { GuideState } from '../../guide/guide-state.svelte'
  import type { Snippet } from 'svelte'
  import { m } from '$lib/paraglide/messages.js'
  import { pictureUrl } from '../../guide/picture'
  import { filledRows, has, listOf, statusOf, textOf, type GuidePerson } from '../../guide/progress'
  import { stepById, type Option } from '../../guide/steps'

  /**
   * The guideline itself, written while the form is filled in. Every entry opens its step;
   * an entry nobody has written yet is a blank line, so the sheet shows what is missing.
   */
  let { guide, people, onopen }: { guide: GuideState; people: GuidePerson[]; onopen: (stepId: string) => void } = $props()

  const g = $derived(guide.guide)
  const loc = $derived(guide.locale)
  const title = (stepId: string) => stepById(stepId).title[loc]
  /** The labels of chosen options, in this language. */
  function chosen(stepId: string, fieldId: string): string[] {
    const f = stepById(stepId).fields.find((x) => x.id === fieldId)
    return f?.type === 'chips' ? f.options.filter((o: Option) => listOf(g, fieldId).includes(o.id)).map((o) => o.label[loc]) : []
  }
  function touchpointState(id: string | undefined): string {
    const f = stepById('touchpoints').fields[0]
    return (f?.type === 'rows' ? f.columns.find((c) => c.id === 'state')?.options?.find((o) => o.id === id)?.label[loc] : undefined) ?? ''
  }

  const customer = $derived([textOf(g, 'customer'), textOf(g, 'problem')].filter(Boolean).join(loc === 'de' ? '. Sie ' : '. They '))
  const tagline = $derived(textOf(g, 'tagline'))
  const colours = $derived(filledRows(g, 'colours').filter((c) => c.hex))
  const headFont = $derived(`font-family:'${textOf(g, 'typeHead').replaceAll("'", '')}',var(--font-sans)`)
  const tested = $derived(filledRows(g, 'readers').length)
</script>

{#snippet entry(stepId: string, label: string, filled: boolean, body: Snippet)}
  {@const active = guide.stepId === stepId}
  {@const status = statusOf(g, stepById(stepId))}
  <button
    type="button"
    class="-mx-3 grid w-[calc(100%+1.5rem)] gap-x-5 gap-y-0.5 rounded-md px-3 py-2 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden sm:grid-cols-[8.5rem_minmax(0,1fr)] {active
      ? 'bg-[#ffc800]/20'
      : 'hover:bg-muted/60'}"
    aria-current={active ? 'step' : undefined}
    data-entry={stepId}
    onclick={() => onopen(stepId)}
  >
    <span class="text-sm text-muted-foreground">{label}</span>
    <span class="min-w-0 text-[0.9375rem] leading-relaxed break-words">
      {#if filled}
        {@render body()}
        {#if status === 'again'}
          <span class="mt-1 block text-sm text-warning">{m.brand_guide_sheet_again()}</span>
        {:else if status === 'decided' && g.decisions[stepId]?.tested === false}
          <span class="mt-1 block text-sm text-muted-foreground">{m.brand_guide_sheet_assumption()}</span>
        {/if}
      {:else}
        <span class="mt-3 block h-px w-full bg-foreground/15"></span>
        <span class="sr-only">{m.brand_guide_sheet_empty()}</span>
      {/if}
    </span>
  </button>
{/snippet}

{#snippet chapter(title: string, body: Snippet)}
  <section class="flex flex-col gap-1 border-t border-foreground pt-3">
    <h3 class="mb-1 text-lg font-medium tracking-[-0.02em]">{title}</h3>
    {@render body()}
  </section>
{/snippet}

<article class="flex flex-col gap-9 rounded-lg bg-card px-6 py-8 text-card-foreground sm:px-10 sm:py-10" aria-label={m.brand_guide_sheet()} data-testid="guide-sheet">
  <header class="flex flex-col gap-4">
    {#if textOf(g, 'logo')}<img src={pictureUrl(textOf(g, 'logo'))} alt="Logo" class="h-14 max-w-48 self-start object-contain object-left" />{/if}
    <h2 class="text-3xl font-medium tracking-[-0.03em] break-words">{textOf(g, 'name') || m.brand_guide_sheet_name()}</h2>
    {#if tagline}<p class="text-xl leading-snug">{tagline}</p>{/if}
    {#if textOf(g, 'short')}<p class="max-w-prose leading-relaxed">{textOf(g, 'short')}</p>{/if}
  </header>

  {#snippet who()}
    {#snippet purpose()}{textOf(g, 'purpose')}{/snippet}
    {@render entry('purpose', title('purpose'), has(g, 'purpose'), purpose)}
    {#snippet vision()}{textOf(g, 'vision')}{/snippet}
    {@render entry('vision', title('vision'), has(g, 'vision'), vision)}
    {#snippet values()}
      {#each filledRows(g, 'values') as v, i (i)}
        <span class="block"><span class="font-medium">{v.name}</span>{#if v.means}<span class="block pb-1.5">{v.means}</span>{/if}</span>
      {/each}
    {/snippet}
    {@render entry('values', title('values'), has(g, 'values'), values)}
  {/snippet}
  {@render chapter(m.brand_guide_sheet_who(), who)}

  {#snippet why()}
    {#snippet audience()}{textOf(g, 'audience') || customer}{/snippet}
    {@render entry(has(g, 'audience') ? 'audience' : has(g, 'customer') && guide.stepId === 'customers' ? 'customers' : 'audience', title('audience'), has(g, 'audience') || customer !== '', audience)}
    {#snippet difference()}{textOf(g, 'difference')}{/snippet}
    {@render entry('difference', title('difference'), has(g, 'difference'), difference)}
    {#snippet proof()}
      {#each filledRows(g, 'proof') as p, i (i)}<span class="block">{p.text}</span>{/each}
    {/snippet}
    {@render entry('proof', title('proof'), has(g, 'proof'), proof)}
  {/snippet}
  {@render chapter(m.brand_guide_sheet_why(), why)}

  {#snippet speak()}
    {#snippet personality()}
      {textOf(g, 'personality')}
      {#each filledRows(g, 'guardrails') as pair, i (i)}<span class="block">{m.brand_guide_sheet_but_not({ x: pair.x || '…', y: pair.y || '…' })}</span>{/each}
    {/snippet}
    {@render entry('personality', title('personality'), has(g, 'personality') || has(g, 'guardrails'), personality)}
    {#snippet voice()}
      {textOf(g, 'voice')}
      {#if textOf(g, 'say')}<span class="block">{m.brand_guide_sheet_say({ words: textOf(g, 'say') })}</span>{/if}
      {#if textOf(g, 'avoid')}<span class="block">{m.brand_guide_sheet_avoid({ words: textOf(g, 'avoid') })}</span>{/if}
      {#each filledRows(g, 'rewrites') as r, i (i)}
        <span class="mt-2 block text-muted-foreground line-through decoration-1">{r.before}</span>
        <span class="block">{r.after}</span>
      {/each}
    {/snippet}
    {@render entry('voice', title('voice'), has(g, 'voice') || has(g, 'rewrites'), voice)}
    {#snippet messages()}{tagline}{/snippet}
    {@render entry('messages', m.brand_guide_sheet_tagline(), tagline !== '', messages)}
  {/snippet}
  {@render chapter(m.brand_guide_sheet_speak(), speak)}

  {#snippet look()}
    {#snippet idea()}{textOf(g, 'idea')}{/snippet}
    {@render entry('idea', title('idea'), has(g, 'idea'), idea)}
    {#snippet elements()}
      {#if colours.length > 0}
        <span class="flex h-20 w-full overflow-hidden rounded-md">
          {#each colours as c, i (i)}<span class="flex-1" style="background:{c.hex};flex-grow:{Math.max(1, 5 - i * 1.5)}"></span>{/each}
        </span>
        <span class="mt-2 mb-3 grid gap-x-4 gap-y-0.5 sm:grid-cols-2">
          {#each colours as c, i (i)}<span class="text-sm"><span class="font-mono">{c.hex}</span> {c.job}</span>{/each}
        </span>
      {/if}
      {#if textOf(g, 'typeHead')}<span class="block" style={headFont}><span class="text-2xl">{textOf(g, 'typeHead')}</span> {m.brand_guide_sheet_headings()}</span>{/if}
      {#if textOf(g, 'typeBody')}<span class="block">{m.brand_guide_sheet_text({ name: textOf(g, 'typeBody') })}</span>{/if}
      {#if textOf(g, 'images')}<span class="block">{m.brand_guide_sheet_pictures({ text: textOf(g, 'images') })}</span>{/if}
      {#if textOf(g, 'layout')}<span class="block">{m.brand_guide_sheet_layout({ text: textOf(g, 'layout') })}</span>{/if}
      {#if has(g, 'ours')}<span class="block">{m.brand_guide_sheet_ours({ list: chosen('elements', 'ours').join(', ') })}</span>{/if}
    {/snippet}
    {@render entry('elements', title('elements'), ['typeHead', 'typeBody', 'images', 'layout', 'ours'].some((f) => has(g, f)) || colours.length > 0, elements)}
    {#snippet rules()}
      {#each filledRows(g, 'rules') as r, i (i)}
        <span class="grid gap-x-4 pb-1.5 sm:grid-cols-2"><span>{r.always ? m.brand_guide_sheet_always({ text: r.always }) : ''}</span><span>{r.never ? m.brand_guide_sheet_never({ text: r.never }) : ''}</span></span>
      {/each}
    {/snippet}
    {@render entry('rules', title('rules'), has(g, 'rules'), rules)}
    {#snippet trials()}
      <span class="grid grid-cols-2 gap-3">
        {#each filledRows(g, 'trials') as t, i (i)}
          <span class="flex flex-col gap-1">{#if t.image}<img src={pictureUrl(t.image)} alt={t.what || m.brand_guide_sheet_in_use()} class="aspect-[4/3] w-full rounded-md bg-muted object-contain" />{/if}<span class="text-sm">{t.what}</span></span>
        {/each}
      </span>
    {/snippet}
    {@render entry('real', m.brand_guide_sheet_in_use(), has(g, 'trials'), trials)}
  {/snippet}
  {@render chapter(m.brand_guide_sheet_look(), look)}

  {#snippet use()}
    {#snippet touchpoints()}
      {#each filledRows(g, 'touchpoints') as t, i (i)}
        <span class="grid grid-cols-[minmax(0,1fr)_auto] gap-4"><span>{t.where}{t.who ? `, ${t.who}` : ''}</span><span class="text-sm text-muted-foreground">{touchpointState(t.state)}</span></span>
      {/each}
    {/snippet}
    {@render entry('touchpoints', title('touchpoints'), has(g, 'touchpoints'), touchpoints)}
    {#snippet introduce()}
      {#if textOf(g, 'team')}<span class="block">{m.brand_guide_sheet_team({ text: textOf(g, 'team') })}</span>{/if}
      {#if textOf(g, 'public')}<span class="block">{m.brand_guide_sheet_public({ text: textOf(g, 'public') })}</span>{/if}
    {/snippet}
    {@render entry('introduce', title('introduce'), has(g, 'team') || has(g, 'public'), introduce)}
    {#snippet care()}
      {#if textOf(g, 'owner')}<span class="block">{m.brand_guide_sheet_owner({ name: textOf(g, 'owner') })}</span>{/if}
      {#if has(g, 'review')}<span class="block">{m.brand_guide_sheet_review({ when: chosen('care', 'review').join(m.brand_guide_sheet_or_when()) })}</span>{/if}
    {/snippet}
    {@render entry('care', title('care'), has(g, 'owner') || has(g, 'review'), care)}
  {/snippet}
  {@render chapter(m.brand_guide_sheet_use(), use)}

  {#if g.decisions.canvas}
    <p class="text-sm text-muted-foreground">
      {m.brand_guide_sheet_approved({ name: people.find((p) => p.id === g.decisions.canvas?.by)?.name ?? '…' })}
      {tested > 0 ? m.brand_guide_sheet_tested({ n: tested }) : m.brand_guide_sheet_untested()}
    </p>
  {/if}
</article>
