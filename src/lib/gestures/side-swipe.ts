import type { SwipeDirection } from './swipe'

/**
 * Opening the shell's side panels with a sideways finger flick on touch
 * (owner, 2026-11-23; trackpad/wheel scrolling dropped 2026-12-21). Pure, no
 * DOM: the `sideSwipe` action (side-swipe-action.ts) feeds it.
 *
 * A gesture is named by where the finger went, so a swipe `right` pulls the
 * left side in and a swipe `left` pulls the right side in.
 */

/** What the shell's panels look like when a swipe lands. */
export type SidePanels = {
  /** The left side is showing: the phone drawer is open, or the desktop sidebar is expanded. */
  leftShown: boolean
  /** The left side covers the page (the phone drawer), so it can be swiped away. */
  leftOverlays: boolean
  /** The right side (the assistant panel) is open. */
  rightShown: boolean
  /** There is a right side at all (the Assistant plugin is on). */
  hasRight: boolean
}

export type SideMove = 'open-left' | 'close-left' | 'open-right' | 'close-right'

/**
 * The page sits between the two sides: swiping right first puts away the
 * right side, then pulls in the left; swiping left first puts away the
 * overlaid left side (the phone drawer), then pulls in the right. The
 * docked desktop sidebar is never swiped away — it does not cover anything.
 */
export function sideMove(direction: SwipeDirection, panels: SidePanels): SideMove | null {
  if (direction === 'right') {
    if (panels.rightShown) return 'close-right'
    return panels.leftShown ? null : 'open-left'
  }
  if (panels.leftShown && panels.leftOverlays) return 'close-left'
  return panels.hasRight && !panels.rightShown ? 'open-right' : null
}

export const PEEK_MAX_PX = 48

/**
 * Convert a raw horizontal gesture delta (`dx > 0` = right, `dx < 0` = left)
 * into a smooth bounded live peek offset in px, or 0 if no panel can move that way.
 */
export function peekOffset(dx: number, panels: SidePanels, maxPx = PEEK_MAX_PX): number {
  if (!Number.isFinite(dx) || dx === 0 || maxPx <= 0) return 0
  const direction: SwipeDirection = dx > 0 ? 'right' : 'left'
  if (sideMove(direction, panels) === null) return 0
  const abs = Math.abs(dx)
  const damped = (abs * maxPx) / (abs + maxPx)
  const signed = Math.sign(dx) * damped
  const rounded = Math.round(signed * 10) / 10
  return rounded === 0 ? 0 : rounded
}

/**
 * Where the phone drawer sits (translateX px, 0 = fully open, -width = fully
 * out) while a finger drags it (Contribute 1bb6c0e5): it follows the finger 1:1,
 * clamped to its own width, so nothing jumps when the swipe lands.
 */
export function drawerFollow(dx: number, width: number, open: boolean): number {
  const x = open ? dx : dx - width
  return Math.min(0, Math.max(-width, x))
}
