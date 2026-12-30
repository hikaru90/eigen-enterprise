<script lang="ts" module>
  import type { LibraryGroup } from '../../../core-modules/email/platform/templates/owl/library'

  /** A library section the builder can add (brand-stamped on the server). */
  export type OwlStudioSection = { key: string; name: string; description: string; html: string; group?: LibraryGroup }
  /** What a section's picture needs beside its HTML: the brand's fonts, its paper, and example values. */
  export type SectionLook = { fontCss: string; font: string; paper: string; values: Record<string, string> }
</script>

<script lang="ts">
  import { Text } from '$lib/components/ui/typography'
  import { m } from '$lib/paraglide/messages.js'
  import { substitute } from '../../../core-modules/email/platform/templates/variables'
  import MailThumb from '../mail-thumb.svelte'

  /** Every section that can be added, as a picture: the company's own first, then the studio's by what they are for. */
  let {
    library,
    saved,
    look,
    columns = false,
    onpick,
  }: {
    library: OwlStudioSection[]
    saved: OwlStudioSection[]
    look: SectionLook
    /** Side by side (the "Add a section" dialog) instead of one column (the rail). */
    columns?: boolean
    onpick: (section: OwlStudioSection) => void
  } = $props()

  const NAMES: Record<LibraryGroup, () => string> = {
    brand: m.email_group_brand,
    start: m.email_group_start,
    say: m.email_group_say,
    show: m.email_group_show,
    ask: m.email_group_ask,
    end: m.email_group_end,
    simple: m.email_group_simple,
  }
  const ORDER: LibraryGroup[] = ['brand', 'start', 'say', 'show', 'ask', 'end', 'simple']
  const groups = $derived(
    [
      { id: 'saved', name: m.email_group_saved(), sections: saved },
      ...ORDER.map((g) => ({ id: g as string, name: NAMES[g](), sections: library.filter((s) => (s.group ?? 'simple') === g) })),
    ].filter((g) => g.sections.length > 0),
  )
  const page = (s: OwlStudioSection) =>
    `<!doctype html><html><head><style>${look.fontCss}table{border-collapse:collapse}img{max-width:100%}body{margin:0;background:${look.paper};font-family:${look.font.replace(/</g, '')}}</style></head><body>${substitute(s.html, look.values, { escape: true }).output}</body></html>`
</script>

<div class="flex flex-col gap-6" data-testid="owl-library">
  {#each groups as group (group.id)}
    <section class="flex flex-col gap-3" aria-label={group.name}>
      <Text size="small" tone="muted">{group.name}</Text>
      <div class="gap-4 {columns ? 'grid grid-cols-2 @xl:grid-cols-3' : 'flex flex-col'}">
        {#each group.sections as s (s.key)}
          <button
            type="button"
            class="group/tile flex min-w-0 flex-col gap-1.5 text-left outline-hidden"
            title={s.description || undefined}
            onclick={() => onpick(s)}
            data-testid={group.id === 'saved' ? `owl-saved-${s.key}` : `owl-library-${s.key}`}
          >
            <MailThumb
              html={page(s)}
              width={620}
              class="rounded-lg shadow-(--field-shadow) transition-shadow group-hover/tile:ring-2 group-hover/tile:ring-ring group-focus-visible/tile:ring-2 group-focus-visible/tile:ring-ring"
            />
            <Text size="small" truncate>{s.name}</Text>
          </button>
        {/each}
      </div>
    </section>
  {/each}
</div>
