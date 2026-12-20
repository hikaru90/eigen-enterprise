import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { AA_TEXT, AA_UI, contrastRatio, parseColor } from '$lib/brand-theme/contrast'
import { cssBlock, stripCssComments } from '$lib/a11y/theme-contexts'

/**
 * The Tiles kit (docs/design-system.md › Tiles) holds the app's AA bar in
 * light and Ocean dark: text 4.5:1, marks (dots, bars, rules, rings) 3:1.
 */

const here = path.dirname(fileURLToPath(import.meta.url))
const css = stripCssComments(readFileSync(path.join(here, 'tiles.css'), 'utf-8'))
const light = cssBlock(css, ':root')
const modes = { light, dark: { ...light, ...cssBlock(css, '.dark') } }

const ratio = (tokens: Record<string, string>, fg: string, on: string) => {
  const colour = (name: string) => {
    const value = tokens[name]
    if (value === undefined) throw new Error(`tiles.css does not declare ${name}`)
    return parseColor(value, name)
  }
  return contrastRatio(colour(fg), colour(on))
}

const TEXT: [string, string][] = [
  ['--tiles-ink', '--tiles-surface'],
  ['--tiles-soft', '--tiles-surface'],
  ['--tiles-soft', '--tiles-raised'],
  ['--tiles-on-accent', '--tiles-accent-fill'],
  ['--tiles-ink', '--tiles-paper'],
]
const MARKS: [string, string][] = [
  ['--tiles-accent', '--tiles-surface'],
  ['--tiles-bar', '--tiles-surface'],
]

describe('tiles kit meets WCAG 2.1 AA', () => {
  for (const [mode, tokens] of Object.entries(modes)) {
    for (const [fg, on] of TEXT) {
      it(`${mode}: ${fg} on ${on} ≥ ${AA_TEXT}:1`, () => {
        expect(ratio(tokens, fg, on)).toBeGreaterThanOrEqual(AA_TEXT)
      })
    }
    for (const [fg, on] of MARKS) {
      it(`${mode}: ${fg} on ${on} ≥ ${AA_UI}:1`, () => {
        expect(ratio(tokens, fg, on)).toBeGreaterThanOrEqual(AA_UI)
      })
    }
    it(`${mode}: night tile text and secondary text ≥ ${AA_TEXT}:1 on its ground`, () => {
      expect(ratio(tokens, '--tiles-night-ink', '--tiles-night')).toBeGreaterThanOrEqual(AA_TEXT)
      expect(ratio(tokens, '--tiles-night-soft', '--tiles-night')).toBeGreaterThanOrEqual(AA_TEXT)
    })
  }
})
