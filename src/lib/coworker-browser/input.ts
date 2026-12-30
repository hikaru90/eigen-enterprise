/**
 * What a person in control of a co-worker's browser does over its live picture, as the browser's own
 * input (the shapes ee/src/browser/worker.ts takes). A password may be among it: nothing here keeps,
 * logs or repeats an event, and a failure says only that it failed.
 */

/** The browser's page, in its own pixels (VIEWPORT in ee/src/browser/worker.ts). */
export const BROWSER_VIEWPORT = { width: 1280, height: 800 }

export type BrowserInput =
  | { type: 'mouse'; action: 'move' | 'down' | 'up'; x: number; y: number; button: 'none' | 'left' | 'middle' | 'right'; clicks: number; modifiers: number }
  | { type: 'wheel'; x: number; y: number; dx: number; dy: number }
  | { type: 'key'; action: 'down' | 'up'; key: string; code: string; keyCode: number; text?: string; modifiers: number }
  | { type: 'text'; text: string }

type Modified = Pick<KeyboardEvent, 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>

export const modifiersOf = (e: Modified): number => (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0)

const NAMED = new Set(['Enter', 'Tab', 'Backspace', 'Delete', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'])

/**
 * A key for the browser, or null where the person's own browser goes on with it: shortcuts, a paste and
 * an accent or word being composed (their text arrives as input).
 */
export function keyInput(e: Modified & Pick<KeyboardEvent, 'code' | 'isComposing' | 'key' | 'keyCode'>, action: 'down' | 'up'): BrowserInput | null {
  if (e.isComposing) return null
  const base = { type: 'key' as const, action, key: e.key, code: e.code, keyCode: Math.min(e.keyCode, 255) }
  if (NAMED.has(e.key)) {
    return { ...base, modifiers: modifiersOf(e), ...(e.key === 'Enter' && action === 'down' ? { text: '\r' } : {}) }
  }
  if ([...e.key].length !== 1) return null
  // Select all, wherever the person sits (Cmd on a Mac): the browser runs on Linux.
  if ((e.ctrlKey || e.metaKey) && !e.altKey) return e.key.toLowerCase() === 'a' ? { ...base, modifiers: 2 } : null
  // A character, also one made with Alt or AltGr ("@" on a German keyboard): only what it writes counts.
  return { ...base, modifiers: e.shiftKey ? 8 : 0, ...(action === 'down' ? { text: e.key } : {}) }
}

/** A point on the picture in the page's own pixels, kept inside it. */
export function pagePoint(e: { clientX: number; clientY: number }, box: { left: number; top: number; width: number; height: number }): { x: number; y: number } {
  const at = (v: number, size: number, max: number) => Math.round(Math.min(Math.max(v / size, 0), 1) * (max - 1))
  return { x: at(e.clientX - box.left, box.width, BROWSER_VIEWPORT.width), y: at(e.clientY - box.top, box.height, BROWSER_VIEWPORT.height) }
}

/** Sends input in order, one request at a time; what gathers meanwhile goes together, mouse moves as the last one. */
export class InputSender {
  private events: BrowserInput[] = []
  private sending = false

  constructor(
    private readonly post: (events: BrowserInput[]) => Promise<boolean>,
    private readonly failed: () => void,
  ) {}

  push(event: BrowserInput): void {
    const last = this.events.at(-1)
    if (event.type === 'mouse' && event.action === 'move' && last?.type === 'mouse' && last.action === 'move') this.events.pop()
    this.events.push(event)
    if (!this.sending) void this.flush()
  }

  private async flush(): Promise<void> {
    this.sending = true
    while (this.events.length > 0) {
      const batch = this.events.splice(0, 200)
      if (!(await this.post(batch).catch(() => false))) {
        // What was meant to follow would land in the wrong place.
        this.events = []
        this.failed()
      }
    }
    this.sending = false
  }
}
