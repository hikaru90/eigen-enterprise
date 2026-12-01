<script lang="ts">
  import ArrowUpRight from '@lucide/svelte/icons/arrow-up-right'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import type { Pathname } from '$app/types'
  import { Button } from '$lib/components/ui/button'
  import { Switch } from '$lib/components/ui/switch'
  import type { ModuleOverview } from '$lib/server/overview/overview'
  import { iconFor } from '$lib/shell/module-icon'
  import { isDark, markOf, toneOf } from '$lib/shell/module-tone'

  /**
   * A dashboard card for one active module: status dot, key counts, link to
   * its page. `href` is the module's page as the nav lists it for this
   * person; null = a page they can't open (e.g. Website for a member), so the
   * card shows the module but is no link — never a way into a 403.
   * On/off is a real switch (Contribute aa81ca5c): `canSwitch` (who may open
   * Settings → Plugins) makes it the same switch as there — on is direct, off
   * asks first — sent to that page's actions (kernel.module_activate /
   * module_deactivate); without it the switch only shows the state.
   * On is green, off is coral (wish 08491748). A module that cannot run on this
   * server (`unavailable`: a module it requires is not here) offers no switch-on
   * and says why (wish ab07738a) — never a switch that only fails.
   */
  let {
    module,
    href,
    canSwitch = false,
  }: { module: ModuleOverview; href: Pathname | null; canSwitch?: boolean } = $props()

  // Switching off an unavailable module that is somehow on stays possible; switching it on is not.
  const switchable = $derived(canSwitch && !(module.unavailable && !module.active))

  let confirming = $state(false)
  let pending = $state(false)
  let switchForm = $state<HTMLFormElement | null>(null)

  function requestSwitch(next: boolean) {
    if (!switchable || pending) return
    if (next) {
      confirming = false
      switchForm?.requestSubmit()
    } else {
      confirming = true
    }
  }

  const sending = () => {
    pending = true
    return async ({ update }: { update: () => Promise<void> }) => {
      await update()
      pending = false
      confirming = false
    }
  }

  // The part's neutral stage, its website colour on the mark, its icon (module-tone.ts).
  const tone = $derived(toneOf(module.id))
  const mark = $derived(markOf(module.id, isDark(tone)))
  const Icon = $derived(iconFor(module.id))
  const linkHref = $derived(href ? (href as string) : null)
</script>

<!-- A stage (near-square) with the part's mark, the name, and its counts as pills. -->
<!-- The whole card is the link (the name's link stretches over it); the switch sits above it. -->
<div
  class="stage stage-{tone} group relative min-h-48 items-stretch justify-start p-5 {href
    ? 'transition-transform hover:-translate-y-px has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring has-[a:focus-visible]:ring-offset-2'
    : ''}"
  data-testid="module-card"
>
  <div class="flex min-w-0 items-center justify-between gap-2">
    <span class="mark mark-{mark} size-10 rounded-[0.75rem]" aria-hidden="true" data-testid="module-card-mark">
      <Icon class="size-[18px]" strokeWidth={1.75} />
    </span>
    <Switch
      bind:checked={() => module.active, requestSwitch}
      disabled={!switchable || pending}
      aria-label={`${module.name} ${module.active ? 'on' : 'off'}`}
      data-testid="module-card-switch"
      class="relative z-10 data-checked:border-(--tone-green-deep) data-checked:bg-(--tone-green) data-unchecked:bg-(--tone-coral) dark:data-unchecked:bg-(--tone-coral) data-disabled:cursor-default data-disabled:opacity-100"
    />
  </div>
  <h3 class="mt-auto flex min-w-0 items-center gap-1.5 pt-6 text-[15px] font-medium">
    {#if linkHref}
      <a
        href={resolve(...([linkHref] as unknown as Parameters<typeof resolve>))}
        class="min-w-0 truncate rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring after:absolute after:inset-0 after:content-['']"
      >
        {module.name}
      </a>
    {:else}
      <span class="min-w-0 truncate">{module.name}</span>
    {/if}
    {#if linkHref}
      <ArrowUpRight
        class="size-4 shrink-0 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
        aria-hidden="true"
      />
    {/if}
  </h3>
  <p class="on-soft mt-1 line-clamp-2 text-sm leading-relaxed">{module.description}</p>
  {#if module.unavailable && !module.active}
    <p class="on-soft mt-3 text-sm" data-testid="module-card-unavailable">
      Not available on this server: it needs a part this server does not run.
    </p>
  {:else if module.counts.length > 0}
    <dl class="mt-3 flex flex-wrap gap-1.5">
      {#each module.counts as count (count.label)}
        <div class="chip chip-wash min-w-0">
          <dt class="on-soft">{count.label}</dt>
          <dd class="font-mono" data-testid="module-card-count-{count.label}">{count.value}</dd>
        </div>
      {/each}
    </dl>
  {:else if module.note}
    <p class="on-soft mt-3 text-sm">{module.note}</p>
  {:else if module.results.length > 0}
    <p class="mt-3 truncate text-sm">
      {module.results[0].label}{#if module.results[0].detail}<span class="on-soft">
          · {module.results[0].detail}</span
        >{/if}
    </p>
  {/if}
  {#if switchable}
    <form
      method="post"
      action={`${resolve('/settings/modules')}?/${confirming || module.active ? 'deactivate' : 'activate'}`}
      use:enhance={sending}
      bind:this={switchForm}
      class="relative z-10"
      data-testid="module-card-switch-form"
    >
      <input type="hidden" name="module_id" value={module.id} />
      {#if confirming}
        <div class="mt-3 space-y-2 rounded-md bg-background/80 p-3 text-xs" data-testid="module-card-confirm">
          <p class="text-sm font-medium">Switch off {module.name}?</p>
          <p class="on-soft">Its sidebar entry dims and the agent loses its tools. Everything it stored is kept.</p>
          <div class="flex gap-2">
            <Button type="submit" size="sm" variant="destructive" disabled={pending}>Switch off</Button>
            <Button type="button" size="sm" variant="ghost" onclick={() => (confirming = false)}>Cancel</Button>
          </div>
        </div>
      {/if}
    </form>
  {/if}
</div>
