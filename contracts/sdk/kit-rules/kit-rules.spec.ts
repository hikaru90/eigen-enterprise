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

  it('catches hand-built tab bars: a role=tablist element and a rounded-full bg-muted p-0.5/p-1 track', () => {
    const src = `<div class="flex gap-0.5 rounded-full bg-muted p-0.5" role="tablist"><button>A</button></div>
<div class="inline-flex items-center gap-0.5 rounded-full bg-muted/60 p-1"><button>Week</button></div>
<fieldset class="inline-flex flex-wrap gap-0.5 rounded-full bg-muted p-0.5"><label>One</label></fieldset>
<div class="flex gap-1 border-b border-border" role="tablist"><button>Tab</button></div>`
    const hits = kitHits('x.svelte', src)
    expect(hits.map((h) => `${h.line} ${h.rule}`)).toEqual(['1 hand-built-tabs', '2 hand-built-tabs', '3 hand-built-tabs', '4 hand-built-tabs'])
    expect(hits[0].message).toContain('PillTabs')
  })

  it('catches hand-built fields, and lets kit fields, unseen inputs, colour wells, sliders and canvas fields through', () => {
    const raw = `<input bind:value={a} class="border px-2" />
<input type="checkbox" bind:checked={b} />
<textarea rows="2"></textarea>
<select name="shows"><option>A</option></select>`
    expect(kitHits('x.svelte', raw).map((h) => `${h.line} ${h.rule}`)).toEqual([1, 2, 3, 4].map((n) => `${n} hand-built-field`))
    // However deep the code in an attribute nests, and whatever a condition may hide.
    const deep = `<input oninput={(e) => { if (a) { b = { c: { d: \`\${e} > 1\` } } } }} class="w-full" />
<textarea class="{open ? 'flex' : 'hidden'} w-full"></textarea>`
    expect(kitHits('x.svelte', deep).map((h) => `${h.line} ${h.rule}`)).toEqual(['1 hand-built-field', '2 hand-built-field'])
    const ok = `<Input bind:value={a} /><NativeSelect name="shows"></NativeSelect><Checkbox bind:checked={b} />
<input type="hidden" name="id" value="1" /><input type="file" /><input type="color" /><input type="range" />
<input type="radio" class="peer sr-only" /><textarea data-canvas-field class="absolute"></textarea>`
    expect(kitHits('x.svelte', ok)).toEqual([])
  })

  it('lets PillTabs, avatars/dots/meters, a canvas strip (data-canvas-tabs) and the kit parts (ui/) through', () => {
    const use = `<PillTabs role="tablist" label="Views" tabs={tabs} current="a" />
<span class="flex size-5 items-center justify-center rounded-full bg-muted"></span>
<div class="h-2 overflow-hidden rounded-full bg-muted"></div>
<span class="rounded-full bg-muted px-1.5">3</span>
<div class="flex items-center gap-0.5 border-t bg-muted/30 px-1 py-1" role="tablist" data-canvas-tabs aria-label="Sheets"></div>`
    expect(kitHits('x.svelte', use)).toEqual([])
    const track = `<div class="relative flex h-(--control-h) items-center gap-0.5 rounded-full bg-muted p-1 {className}" {role}></div>`
    expect(kitHits('src/lib/components/page/pill-tabs.svelte', track)).toEqual([])
    const primitive = `<div class="inline-flex items-center rounded-full bg-muted p-1" role="tablist"></div>`
    expect(kitHits('src/lib/components/ui/tabs/tabs-list.svelte', primitive)).toEqual([])
  })
})
