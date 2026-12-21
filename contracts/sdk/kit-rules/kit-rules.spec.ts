import { describe, expect, it } from 'vitest'
import { kitHits } from './rules.ts'
import { scanKit } from './cli.ts'

/**
 * The kit gate (owner 2026-12-21, docs/design-system.md › The kit): the core's own UI breaks none of the kit
 * rules, and the rules catch what they say they catch.
 */
describe('kit rules', () => {
  it('the core UI (src) has no kit-rule hits', () => {
    const hits = scanKit(['src'])
    expect(hits.map((h) => `${h.file}:${h.line} [${h.rule}] ${h.snippet}`)).toEqual([])
  })

  it('catches a hand-sized Button, a raw heading, off-scale text, an off-scale icon and grid centring', () => {
    const src = `<script>import X from '@lucide/svelte/icons/x'</script>
<Button class="h-7 px-2 text-sm">Go</Button>
<h2 class="text-[15px]">Title</h2>
<X class="size-3.5" />
<span class="inline-grid place-items-center">1</span>
<span class="chip chip-line">Old</span>
<UserAvatar name="A" size="md" />
<button class="h-8 rounded-md border px-3">Hand-built</button>`
    expect(kitHits('x.svelte', src).map((h) => h.rule).sort()).toEqual(
      ['avatar-size', 'hand-built-control', 'icon-size', 'kit-override', 'legacy-chip', 'not-flex', 'off-scale-text', 'raw-heading'].sort(),
    )
  })

  it('lets kit sizes, link buttons and canvas items through', () => {
    const src = `<script>import X from '@lucide/svelte/icons/x'</script>
<Button size="xs" class="ml-auto">Go</Button>
<Button variant="link" class="h-auto px-0">Text</Button>
<X class="size-4" />
<Heading level={2}>Title</Heading>
<button class="absolute h-6 rounded-sm border" style="top: 10px">Event</button>`
    expect(kitHits('x.svelte', src)).toEqual([])
  })
})
