import { afterEach, describe, expect, it } from 'vitest'
import { activeVisualSetCss } from './emitter'

/**
 * Wish 95027aca: the style looked wrong after switching Light/Dark in Settings.
 * The active set's override must win in BOTH modes whatever the order of the
 * app's own unlayered `.dark` block (route CSS can land after the head tag on
 * client navigation), and a set without dark tokens must not paint its light
 * colours over dark mode.
 */
const root = () => document.documentElement
const added: HTMLStyleElement[] = []

function addStyle(css: string): void {
  const el = document.createElement('style')
  el.textContent = css
  document.head.append(el)
  added.push(el)
}

const background = () => getComputedStyle(root()).getPropertyValue('--background').trim()

const APP_CSS = ':root { --background: #ffffff; } .dark { --background: #161616; }'

describe('active visual set cascade, light and dark', () => {
  afterEach(() => {
    for (const el of added.splice(0)) el.remove()
    root().classList.remove('dark')
  })

  it('the set wins in light and dark even when the app CSS comes after it', () => {
    addStyle(activeVisualSetCss({ '--background': '#e8ede5' }, { '--background': '#0b0f0c' }))
    addStyle(APP_CSS)
    expect(background()).toBe('#e8ede5')
    root().classList.add('dark')
    expect(background()).toBe('#0b0f0c')
    root().classList.remove('dark')
    expect(background()).toBe('#e8ede5')
  })

  it('a set without dark tokens leaves dark mode to the app dark theme', () => {
    addStyle(APP_CSS)
    addStyle(activeVisualSetCss({ '--background': '#e8ede5' }, null))
    expect(background()).toBe('#e8ede5')
    root().classList.add('dark')
    expect(background()).toBe('#161616')
  })
})
