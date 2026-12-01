import { playBootSwell, primeBootSound } from '$lib/sound/boot-sound'

/**
 * The boot sequence's timing (phase-2e), shared by the owner's welcome tour
 * (welcome-wizard.svelte) and the member first-run (member-welcome.svelte):
 * how long the opening breathes, the act timers, and prefers-reduced-motion.
 */

/** How long the boot light holds before the greeting. */
export const BOOT_MS = 1600
/** How long the greeting holds before the sequence goes on. */
export const HELLO_MS = 2200

/** Timers that all stop together when the sequence unmounts. */
export function bootTimers(): { later: (fn: () => void, ms: number) => void; clear: () => void } {
  let timers: Array<ReturnType<typeof setTimeout>> = []
  return {
    later(fn, ms) {
      timers.push(setTimeout(fn, ms))
    },
    clear() {
      for (const t of timers) clearTimeout(t)
      timers = []
    },
  }
}

/** Reports prefers-reduced-motion now and on every change; returns the unsubscribe. */
export function watchReducedMotion(onChange: (reduced: boolean) => void): () => void {
  const media = window.matchMedia('(prefers-reduced-motion: reduce)')
  onChange(media.matches)
  const listener = (e: MediaQueryListEvent) => onChange(e.matches)
  media.addEventListener('change', listener)
  return () => media.removeEventListener('change', listener)
}

/** The opening's sound: primes the audio and plays the swell as the orb blooms. */
export function openBootSequence(): void {
  primeBootSound()
  playBootSwell()
}
