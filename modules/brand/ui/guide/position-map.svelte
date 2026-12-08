<script lang="ts">
  import type { GuideState } from '../../guide/guide-state.svelte'
  import type { Row } from '../../guide/steps'
  import { Input } from '$lib/components/ui/input'
  import { m } from '$lib/paraglide/messages.js'
  import { filledRows, rowsOf } from '../../guide/progress'

  /** The 2×2 map of the workbook: the alternatives from "Market" and you, placed by hand. */
  let { guide }: { guide: GuideState } = $props()

  const AXES = [
    { id: 'left', label: m.brand_guide_map_left, ex: { software: { en: 'Done by hand', de: 'Von Hand' }, trade: { en: 'Standard sizes', de: 'Von der Stange' }, service: { en: 'About numbers', de: 'Um Zahlen' } }, at: 'left-2 top-1/2 -translate-y-1/2' },
    { id: 'right', label: m.brand_guide_map_right, ex: { software: { en: 'Runs by itself', de: 'Von selbst' }, trade: { en: 'Made to measure', de: 'Nach Maß' }, service: { en: 'About people', de: 'Um Menschen' } }, at: 'right-2 top-1/2 -translate-y-1/2 text-right' },
    { id: 'top', label: m.brand_guide_map_top, ex: { software: { en: 'For small teams', de: 'Für kleine Teams' }, trade: { en: 'One person does it all', de: 'Alles aus einer Hand' }, service: { en: 'Early', de: 'Früh' } }, at: 'left-1/2 top-2 -translate-x-1/2 text-center' },
    { id: 'bottom', label: m.brand_guide_map_bottom, ex: { software: { en: 'For big firms', de: 'Für große Firmen' }, trade: { en: 'Many hands', de: 'Viele Hände' }, service: { en: 'Last minute', de: 'Im letzten Moment' } }, at: 'bottom-2 left-1/2 -translate-x-1/2 text-center' },
  ] as const

  /** The company's own point; stored under this name in every language. */
  const US = ' us'

  let box = $state<HTMLDivElement | null>(null)
  let dragging = $state<string | null>(null)

  const axes = $derived<Row>(rowsOf(guide.guide, 'mapAxes')[0] ?? {})
  const names = $derived([...new Set([...filledRows(guide.guide, 'alternatives').map((r) => r.name ?? '').filter(Boolean), US])])
  const places = $derived(rowsOf(guide.guide, 'map'))
  const placed = $derived(
    names.map((name, i) => {
      const p = places.find((r) => r.name === name)
      return { name, x: Number(p?.x ?? (name === US ? 72 : 22 + ((i * 25) % 60))), y: Number(p?.y ?? (name === US ? 26 : 62 + ((i * 12) % 30))) }
    }),
  )
  const shown = (name: string) => (name === US ? m.brand_guide_map_us() : name)
  const clamp = (n: number) => Math.round(Math.max(6, Math.min(94, n)))

  function place(name: string, x: number, y: number) {
    guide.set('map', [...placed.filter((p) => p.name !== name), { name, x: clamp(x), y: clamp(y) }].map((p) => ({ name: p.name, x: String(p.x), y: String(p.y) })))
  }
  function move(event: PointerEvent, name: string) {
    if (dragging !== name || !box) return
    const r = box.getBoundingClientRect()
    place(name, ((event.clientX - r.left) / r.width) * 100, ((event.clientY - r.top) / r.height) * 100)
  }
  function nudge(event: KeyboardEvent, p: { name: string; x: number; y: number }) {
    const by = { ArrowLeft: [-4, 0], ArrowRight: [4, 0], ArrowUp: [0, -4], ArrowDown: [0, 4] }[event.key]
    if (!by) return
    event.preventDefault()
    place(p.name, p.x + by[0], p.y + by[1])
  }
</script>

<div class="flex flex-col gap-3">
  <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
    {#each AXES as axis (axis.id)}
      <div class="flex flex-col gap-1">
        <label class="text-xs text-muted-foreground" for="map-axis-{axis.id}">{axis.label()}</label>
        <Input
          id="map-axis-{axis.id}"
          class="bg-card"
          placeholder={axis.ex[guide.kind][guide.locale]}
          value={axes[axis.id] ?? ''}
          oninput={(e) => guide.setCell('mapAxes', 0, axis.id, e.currentTarget.value)}
        />
      </div>
    {/each}
  </div>
  <div bind:this={box} class="relative aspect-[16/10] w-full touch-none overflow-hidden rounded-lg bg-card select-none">
    <span class="absolute inset-x-0 top-1/2 h-px bg-border"></span>
    <span class="absolute inset-y-0 left-1/2 w-px bg-border"></span>
    {#each AXES as axis (axis.id)}
      <span class="absolute max-w-[40%] bg-card px-1 text-xs text-muted-foreground {axis.at}">{axes[axis.id] || axis.label()}</span>
    {/each}
    {#each placed as p (p.name)}
      <button
        type="button"
        class="absolute max-w-40 -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none truncate rounded-full px-2.5 py-1 text-xs font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden active:cursor-grabbing {p.name === US
          ? 'z-10 bg-[var(--tone-yellow)] text-[#111111]'
          : 'bg-secondary text-secondary-foreground'}"
        style="left:{p.x}%;top:{p.y}%"
        aria-label={m.brand_guide_map_move({ name: shown(p.name) })}
        onpointerdown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          dragging = p.name
        }}
        onpointermove={(e) => move(e, p.name)}
        onpointerup={() => (dragging = null)}
        onpointercancel={() => (dragging = null)}
        onkeydown={(e) => nudge(e, p)}>{shown(p.name)}</button
      >
    {/each}
  </div>
</div>
