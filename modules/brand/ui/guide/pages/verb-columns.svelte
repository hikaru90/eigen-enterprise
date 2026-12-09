<script lang="ts">
  import type { GuideState } from '../../../guide/guide-state.svelte'
  import { m } from '$lib/paraglide/messages.js'
  import { listOf } from '../../../guide/progress'
  import type { Field, Step } from '../../../guide/steps'
  import CircleWord from '../circle-word.svelte'

  /** 1.3 (workbook page 4): action verbs in six columns, from knowledge to creating; circle yours. */
  let { guide, step }: { guide: GuideState; step: Step } = $props()

  const field = $derived(step.fields.find((f) => f.id === 'verbs') as Field & { type: 'circle' })
  const on = $derived(listOf(guide.guide, field.id))
  const ghost = $derived(guide.example ? (field.ex?.[guide.shownKind] ?? []) : [])
</script>

<div class="flex flex-col gap-5">
  <p class="text-sm text-muted-foreground" role="status">{on.length > 0 ? m.brand_guide_circled_n({ n: on.length }) : m.brand_guide_circled_none()}</p>
  <div class="grid grid-cols-2 gap-x-6 gap-y-8 sm:grid-cols-3 xl:grid-cols-6" data-testid="guide-verbs">
    {#each field.groups ?? [] as group (group.id)}
      <div class="flex min-w-0 flex-col">
        <h3 class="mb-3 text-[1.0625rem] font-semibold">{group.label[guide.locale]}</h3>
        <ul class="flex flex-col">
          {#each field.options.filter((o) => o.group === group.id) as o (o.id)}
            <li class="py-[3px]">
              <CircleWord picked={on.includes(o.id)} ghost={ghost.includes(o.id)} class="px-1 text-[0.9375rem] text-foreground/85" onclick={() => guide.toggle(field.id, o.id, on)}>{o.label[guide.locale]}</CircleWord>
            </li>
          {/each}
        </ul>
      </div>
    {/each}
  </div>
</div>
