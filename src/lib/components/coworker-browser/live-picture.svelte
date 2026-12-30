<script lang="ts">
  import { onMount } from 'svelte'
  import { InputSender, keyInput, modifiersOf, pagePoint, type BrowserInput } from '$lib/coworker-browser/input'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * The live picture of a co-worker's browser. In control, a clear text field lies over it and takes the
   * person's mouse, keys, paste and composed letters; it is emptied at once, so nothing typed stays here.
   */
  let {
    coworkerId,
    controlling,
    onstate,
    onfail,
  }: {
    coworkerId: string
    controlling: boolean
    /** What the browser is right now, with each picture. */
    onstate: (s: { state: 'open' | 'closed' | 'held'; controlledBy: string | null }) => void
    onfail: (what: 'input' | 'picture') => void
  } = $props()

  let image = $state<string | null>(null)
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

  onMount(() => {
    const stop = new AbortController()
    void (async () => {
      let after = 0
      let failures = 0
      while (!stop.signal.aborted) {
        try {
          const res = await fetch(`/api/browser/${encodeURIComponent(coworkerId)}/frame?after=${after}`, { signal: stop.signal })
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          const f = await res.json()
          failures = 0
          if (f.state !== 'open') {
            after = 0
            image = null
            onstate({ state: f.state, controlledBy: null })
            await pause(1500)
            continue
          }
          if (f.seq < after) {
            // Another browser than before: its pictures count from the start.
            after = 0
            continue
          }
          if (f.seq !== after) image = f.image
          after = f.seq
          onstate({ state: 'open', controlledBy: f.controlledBy })
          await pause(60)
        } catch {
          if (stop.signal.aborted) return
          if (++failures >= 5) return onfail('picture')
          await pause(1000 * failures)
        }
      }
    })()
    return () => stop.abort()
  })

  const sender = new InputSender(
    async (events) => {
      const res = await fetch(`/api/browser/${encodeURIComponent(coworkerId)}/input`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ events }),
      })
      return res.ok
    },
    () => onfail('input'),
  )

  const BUTTONS = ['left', 'middle', 'right'] as const
  const point = (e: MouseEvent) => pagePoint(e, (e.currentTarget as HTMLElement).getBoundingClientRect())

  function mouse(e: PointerEvent, action: 'down' | 'move' | 'up') {
    if (action === 'down') (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    const held = e.buttons & 1 ? 'left' : 'none'
    sender.push({
      type: 'mouse',
      action,
      ...point(e),
      button: action === 'move' ? held : (BUTTONS[e.button] ?? 'left'),
      clicks: action === 'move' ? 0 : clicks(e, action),
      modifiers: modifiersOf(e),
    })
  }

  /** Pointer events count no clicks; two quick ones in one place are a double click. */
  let last = { at: 0, x: 0, y: 0, n: 0 }
  function clicks(e: PointerEvent, action: 'down' | 'up'): number {
    if (action === 'down') {
      const again = e.timeStamp - last.at < 400 && Math.abs(e.clientX - last.x) < 5 && Math.abs(e.clientY - last.y) < 5
      last = { at: e.timeStamp, x: e.clientX, y: e.clientY, n: again ? Math.min(last.n + 1, 3) : 1 }
    }
    return Math.max(last.n, 1)
  }

  function key(e: KeyboardEvent, action: 'down' | 'up') {
    const event: BrowserInput | null = keyInput(e, action)
    if (!event) return
    e.preventDefault()
    sender.push(event)
  }

  function text(field: HTMLTextAreaElement) {
    const typed = field.value
    field.value = ''
    for (let i = 0; i < typed.length; i += 10_000) sender.push({ type: 'text', text: typed.slice(i, i + 10_000) })
  }
</script>

<div class="relative aspect-[8/5] w-full overflow-hidden rounded-lg border bg-muted" data-testid="browser-picture">
  {#if image}
    <img src="data:image/jpeg;base64,{image}" alt={m.browser_picture()} class="absolute inset-0 size-full" draggable="false" />
  {/if}
  {#if controlling}
    <textarea
      data-canvas-field
      data-testid="browser-control"
      aria-label={m.browser_control_field()}
      class="absolute inset-0 size-full cursor-default resize-none overflow-hidden rounded-lg opacity-0"
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
      data-1p-ignore
      onpointerdown={(e) => mouse(e, 'down')}
      onpointermove={(e) => mouse(e, 'move')}
      onpointerup={(e) => mouse(e, 'up')}
      onpointercancel={(e) => mouse(e, 'up')}
      oncontextmenu={(e) => e.preventDefault()}
      onwheel={(e) => {
        e.preventDefault()
        sender.push({ type: 'wheel', ...point(e), dx: e.deltaX, dy: e.deltaY })
      }}
      onkeydown={(e) => key(e, 'down')}
      onkeyup={(e) => key(e, 'up')}
      oninput={(e) => {
        if (!(e as unknown as InputEvent).isComposing) text(e.currentTarget)
      }}
      oncompositionend={(e) => text(e.currentTarget)}
    ></textarea>
  {/if}
</div>
