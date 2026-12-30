/**
 * The ground a section's box stands on (the paper, the quiet fill, the main colour, the accent), read and changed as
 * one thing: the box, its texts and its button move together, so the text stays readable and the section keeps
 * following the brand's tokens. Browser only (DOMParser), like studio-client.ts.
 */
import { OWL } from './format'
import { gradientPinColor, mergeStyleDecls, parseStyleDecls } from './style'
import { tokenRefs } from './token-refs'
import { GROUNDS, type Ground } from './sections'

const INK: Record<Ground, { ink: string; soft: string }> = {
  surface: { ink: 'foreground', soft: 'mutedForeground' },
  muted: { ink: 'foreground', soft: 'mutedForeground' },
  primary: { ink: 'primaryForeground', soft: 'primaryForeground' },
  accent: { ink: 'accentForeground', soft: 'accentForeground' },
}
/** A button is the main colour everywhere, and the paper on the main colour. */
const buttonOn = (ground: Ground): { bg: string; ink: string } =>
  ground === 'primary' ? { bg: 'surface', ink: 'foreground' } : { bg: 'primary', ink: 'primaryForeground' }

/** A quieter text keeps this mark on grounds that have one ink only, so it is quiet again on the next. */
const SOFT = 'data-owl-soft'

function fragment(html: string): HTMLElement {
  const root = new DOMParser().parseFromString(`<div id="owl-ground">${html}</div>`, 'text/html').getElementById('owl-ground')
  if (!root) throw new Error('This section cannot be read')
  return root
}

const tokenOf = (el: Element, prop: string) => tokenRefs(el.getAttribute(OWL.token)).find(([p]) => p === prop)?.[1] ?? null
const isGround = (name: string | null): name is Ground => (GROUNDS as readonly (string | null)[]).includes(name)
const isButtonCell = (el: Element) => parseStyleDecls(el.getAttribute('style')).some(([p]) => p === 'mso-padding-alt')

/** The section's box: the cell with a ground of its own that holds the section's texts (never a button's cell). */
function boxOf(root: Element): Element | null {
  const marked = root.querySelector('td.owl-box')
  if (marked) return marked
  return [...root.querySelectorAll('td')].find((td) => isGround(tokenOf(td, 'background-color')) && !isButtonCell(td) && td.querySelector(`[${OWL.slot}]`)) ?? null
}

/** Whether a section has a box, and the ground it follows (null: a colour of its own, set by hand). */
export function sectionGround(html: string): { ground: Ground | null } | null {
  const box = boxOf(fragment(html))
  if (!box) return null
  const token = tokenOf(box, 'background-color')
  return { ground: isGround(token) ? token : null }
}

function setTokens(el: Element, next: Array<[prop: string, token: string]>, tokens: Record<string, string>) {
  const props = new Set(next.map(([p]) => p))
  const kept = tokenRefs(el.getAttribute(OWL.token)).filter(([p]) => !props.has(p))
  el.setAttribute(OWL.token, [...next, ...kept].map(([p, n]) => `${p}:${n}`).join(';'))
  const values = next.map(([p, n]): [string, string] => {
    const v = tokens[n]
    if (!v) throw new Error(`The email design has no “${n}”`)
    return [p, v]
  })
  const bg = values.find(([p]) => p === 'background-color')?.[1]
  const pinned = parseStyleDecls(el.getAttribute('style')).some(([p, v]) => p === 'background-image' && gradientPinColor(v))
  el.setAttribute('style', mergeStyleDecls(el.getAttribute('style'), [...values, ...(bg && pinned ? [['background-image', `linear-gradient(${bg},${bg})`] as [string, string]] : [])], true))
  if (bg && el.hasAttribute('bgcolor')) el.setAttribute('bgcolor', bg)
}

/** The section with its box on another ground. A text coloured by hand (no token) keeps its colour. */
export function withGround(html: string, ground: Ground, tokens: Record<string, string>): string {
  const root = fragment(html)
  const box = boxOf(root)
  if (!box) return html
  const buttons = [...box.querySelectorAll('td, a')].filter((el) => (el.tagName === 'TD' ? isButtonCell(el) : tokenOf(el, 'background-color') !== null))
  const inButton = (el: Element) => buttons.some((b) => b === el || b.contains(el))
  const { ink, soft } = INK[ground]
  const button = buttonOn(ground)
  for (const el of box.querySelectorAll(`[${OWL.token}]`)) {
    const color = tokenOf(el, 'color')
    const bg = tokenOf(el, 'background-color')
    if (inButton(el)) {
      setTokens(el, [...(bg ? [['background-color', button.bg] as [string, string]] : []), ...(color ? [['color', button.ink] as [string, string]] : [])], tokens)
      continue
    }
    if (!color || bg) continue
    if (color === 'mutedForeground') el.setAttribute(SOFT, '')
    setTokens(el, [['color', el.hasAttribute(SOFT) ? soft : ink]], tokens)
  }
  setTokens(box, [['background-color', ground], ['color', ink]], tokens)
  return root.innerHTML
}
