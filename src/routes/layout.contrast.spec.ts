import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  AA_TEXT,
  AA_UI,
  THEME_CONTRAST_PAIRS,
  auditContrast,
  composite,
  contrastRatio,
  parseColor,
  type ContrastPair,
  type Rgba,
} from '$lib/brand-theme/contrast'
import { cssBlock, stripCssComments, themeContexts } from '../lib/a11y/theme-contexts'

/**
 * Accessibility of the app's own theme (Contribute b73604ff, round 3 W6):
 * every token pair the UI paints together meets WCAG 2.1 AA in every context
 * the tokens are composed in, and the global type / focus / motion rules hold.
 */

const here = path.dirname(fileURLToPath(import.meta.url))
const css = stripCssComments(readFileSync(path.join(here, 'layout.css'), 'utf-8'))
const block = (selector: string) => cssBlock(css, selector)

/**
 * Where the tokens are composed (no active brand set); see themeContexts.
 * Plus the ink panel (.ink-scope): surfaces dark in both themes (the call stage).
 */
const BASE_CONTEXTS = themeContexts(css)
const CONTEXTS = {
  ...BASE_CONTEXTS,
  'ink panel': { ...BASE_CONTEXTS.light, ...block('.ink-scope') },
}

/** App-shell surfaces beyond the semantic roles (src/lib/components/app-shell.svelte). */
const SHELL_PAIRS: ContrastPair[] = [
  {
    id: 'foreground on sidebar',
    fg: { token: '--foreground' },
    on: [{ token: '--sidebar' }],
    min: AA_TEXT,
    use: 'nav',
  },
  {
    id: 'muted-foreground on sidebar',
    fg: { token: '--muted-foreground' },
    on: [{ token: '--sidebar' }],
    min: AA_TEXT,
    use: 'nav',
  },
  {
    id: 'ring on sidebar',
    fg: { token: '--ring' },
    on: [{ token: '--sidebar' }],
    min: AA_UI,
    use: 'nav focus',
  },
  {
    id: 'primary on background',
    fg: { token: '--primary' },
    on: [{ token: '--background' }],
    min: AA_TEXT,
    use: 'text-primary links',
  },
  {
    id: 'primary on card',
    fg: { token: '--primary' },
    on: [{ token: '--card' }],
    min: AA_TEXT,
    use: 'text-primary links',
  },
  // The Make a wish button (wish e1ac469b): royal blue in light and dark.
  {
    id: 'accent-wish-foreground on accent-wish',
    fg: { token: '--accent-wish-foreground' },
    on: [{ token: '--accent-wish' }],
    min: AA_TEXT,
    use: 'Make a wish button label',
  },
  // The status pill's "on" dot (src/lib/components/page/status-pill.svelte).
  // Held to the text minimum, not just 3:1, so the token can colour success text too.
  {
    id: 'success on background',
    fg: { token: '--success' },
    on: [{ token: '--background' }],
    min: AA_TEXT,
    use: 'status pill "on" dot, success text',
  },
  {
    id: 'success on card',
    fg: { token: '--success' },
    on: [{ token: '--card' }],
    min: AA_TEXT,
    use: 'status pill "on" dot, success text',
  },
]

describe('app theme tokens meet WCAG 2.1 AA', () => {
  for (const [context, tokens] of Object.entries(CONTEXTS)) {
    describe(context, () => {
      for (const result of auditContrast(tokens, [...THEME_CONTRAST_PAIRS, ...SHELL_PAIRS])) {
        it(`${result.pair.id} ≥ ${result.pair.min}:1 (${result.pair.use})`, () => {
          expect(
            result.ratio,
            `${context}: ${result.pair.id} = ${result.ratio.toFixed(2)}:1`,
          ).toBeGreaterThanOrEqual(result.pair.min)
        })
      }
    })
  }
})

/**
 * The website's accents and gradients (2026-11-16): part marks, the ice and
 * glow stages, the night frame. Their colours are custom properties on their
 * classes (`--mark-bg`/`--mark-fg`, `--stage-bg`/`--stage-fg`/`--on-soft`), so
 * they are measured here like the tokens: against EVERY stop of a gradient.
 */
describe('website accents meet WCAG 2.1 AA', () => {
  const root = block(':root')
  const resolveVars = (value: string): string => {
    let out = value
    for (let i = 0; i < 4 && out.includes('var('); i++) {
      out = out.replace(/var\((--[\w-]+)\)/g, (_, name: string) => {
        const v = root[name]
        if (v === undefined) throw new Error(`layout.css :root does not declare ${name}`)
        return v
      })
    }
    return out
  }
  /** The opaque colours a foreground can land on: each stop, translucent stops over the opaque base. */
  const surfaces = (value: string): Rgba[] => {
    const literals = resolveVars(value).match(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)/gi)
    if (!literals) throw new Error(`no colour stops in "${value}"`)
    const colours = literals.map((c) => parseColor(c, value))
    const base = colours.findLast((c) => c.alpha === 1)
    if (!base) throw new Error(`"${value}" has no opaque stop to paint on`)
    return colours.map((c) => (c.alpha === 1 ? c : composite(c, base)))
  }
  const colour = (value: string): Rgba => parseColor(resolveVars(value), value)
  const worst = (fg: string, on: string): number =>
    Math.min(...surfaces(on).map((s) => contrastRatio(colour(fg), s)))

  for (const name of [
    'blue',
    'ice',
    'green',
    'violet',
    'peach',
    'yellow',
    'grey',
    'ink',
    'white',
  ]) {
    it(`.mark-${name}: the glyph on every stop of its square ≥ ${AA_UI}:1`, () => {
      const mark = block(`.mark-${name}`)
      expect(worst(mark['--mark-fg'], mark['--mark-bg'])).toBeGreaterThanOrEqual(AA_UI)
    })
  }

  it(`.stage-ice: text and secondary text ≥ ${AA_TEXT}:1`, () => {
    const stage = block('.stage-ice')
    expect(worst(stage['--stage-fg'], stage['--stage-bg'])).toBeGreaterThanOrEqual(AA_TEXT)
    expect(worst(stage['--on-soft'], stage['--stage-bg'])).toBeGreaterThanOrEqual(AA_TEXT)
  })

  it(`.stage-glow: text and secondary text on its dark ground ≥ ${AA_TEXT}:1 (the glow rises behind the widget)`, () => {
    const stage = block('.stage-glow')
    expect(worst(stage['--stage-fg'], stage['--stage-bg'])).toBeGreaterThanOrEqual(AA_TEXT)
    expect(worst(stage['--on-soft'], stage['--stage-bg'])).toBeGreaterThanOrEqual(AA_TEXT)
  })

  it('the app frame follows the theme: light and dark frames differ (wish b8ee8878)', () => {
    const light = CONTEXTS['app frame, light']
    const dark = CONTEXTS['app frame, dark']
    for (const token of ['--sidebar', '--background', '--foreground', '--card'] as const) {
      expect(light[token], token).not.toBe(dark[token])
    }
  })

  it(`the light frame (wish e1ac469b): frame text on every stop of its blue corner ≥ ${AA_TEXT}:1`, () => {
    const frame = CONTEXTS['app frame, light']
    expect(css).toMatch(/\n\s*\.frame-night \{\s*background: var\(--gradient-dawn\);/)
    expect(root['--gradient-dawn']).toMatch(/^radial-gradient\(/)
    for (const token of ['--foreground', '--muted-foreground'] as const) {
      expect(worst(frame[token], root['--gradient-dawn'])).toBeGreaterThanOrEqual(AA_TEXT)
    }
  })

  it(`the night frame: frame text on every glow ≥ ${AA_TEXT}:1`, () => {
    const frame = CONTEXTS['app frame, dark']
    for (const token of ['--foreground', '--muted-foreground'] as const) {
      expect(worst(frame[token], root['--gradient-night'])).toBeGreaterThanOrEqual(AA_TEXT)
    }
  })
})

/**
 * Calm dark (owner wish, 2026-12-07: the dark mode was tiring to look at).
 * Small, clear steps between the surfaces, nothing pure black or white, and the
 * website's accents re-tuned for dark still AA.
 */
describe('calm dark', () => {
  const page = CONTEXTS.dark
  const frame = CONTEXTS['app frame, dark']
  const lightness = (value: string) => {
    const c = parseColor(value, value)
    return Math.round(((c.r + c.g + c.b) / 3) * 255)
  }

  it('frame, page, card, raised and hover surfaces rise in small, visible steps', () => {
    const steps = [
      frame['--sidebar'],
      page['--background'],
      page['--card'],
      page['--popover'],
      page['--accent'],
    ].map(lightness)
    for (let i = 1; i < steps.length; i++) {
      expect(steps[i] - steps[i - 1], steps.join(' → ')).toBeGreaterThanOrEqual(5)
      expect(steps[i] - steps[i - 1], steps.join(' → ')).toBeLessThanOrEqual(10)
    }
  })

  it('no pure black ground, no pure white text or button', () => {
    for (const tokens of [page, frame]) {
      for (const t of ['--background', '--card', '--popover', '--sidebar'] as const)
        expect(lightness(tokens[t]), t).toBeGreaterThan(8)
      for (const t of ['--foreground', '--primary'] as const)
        expect(lightness(tokens[t]), t).toBeLessThan(235)
    }
  })

  it('warning text is AA on every surface, in light and dark', () => {
    for (const name of ['light', 'dark', 'public surface, dark mode'] as const)
      for (const surface of ['--background', '--card', '--popover', '--muted'] as const) {
        const tokens = CONTEXTS[name]
        expect(
          contrastRatio(
            parseColor(tokens['--warning'], '--warning'),
            parseColor(tokens[surface], surface),
          ),
          `${name} ${surface}`,
        ).toBeGreaterThanOrEqual(AA_TEXT)
      }
  })

  it('the quiet accents keep their labels readable', () => {
    const ratio = (fg: string, bg: string) =>
      contrastRatio(parseColor(fg, fg), parseColor(bg, bg))
    // White counts and labels on coral and blue; dark glyphs on the light tones.
    for (const t of ['--tone-coral', '--tone-blue'] as const)
      expect(ratio('#ffffff', page[t]), t).toBeGreaterThanOrEqual(AA_TEXT)
    for (const t of ['--tone-ice', '--tone-green', '--tone-yellow', '--tone-tile'] as const)
      expect(ratio('#111111', page[t]), t).toBeGreaterThanOrEqual(AA_TEXT)
    const stops = (v: string) => v.match(/#[0-9a-f]{6}/gi)!
    for (const c of stops(page['--gradient-violet']))
      expect(ratio('#ffffff', c), c).toBeGreaterThanOrEqual(AA_UI)
    for (const c of stops(page['--gradient-peach']))
      expect(ratio('#111111', c), c).toBeGreaterThanOrEqual(AA_UI)
  })

  it('the public light surface does not inherit the quiet accents', () => {
    const pub = CONTEXTS['public surface, dark mode']
    for (const t of Object.keys(block('.dark')).filter((k) => /^--(tone|gradient|warning)/.test(k)))
      expect(pub[t].replace(/\s+/g, ''), t).toBe(CONTEXTS.light[t].replace(/\s+/g, ''))
  })
})

function rem(value: string): number {
  const m = value.trim().match(/^([\d.]+)rem$/)
  if (!m) throw new Error(`expected a rem length, got "${value}"`)
  return Number(m[1])
}

describe('global type, focus and motion', () => {
  const theme = block('@theme')

  it('the smallest text step is 13px, with a comfortable line height', () => {
    expect(rem(theme['--text-xs']) * 16).toBeGreaterThanOrEqual(13)
    const lh = theme['--text-xs--line-height'].match(/^calc\(([\d.]+) \/ ([\d.]+)\)$/)
    expect(lh, theme['--text-xs--line-height']).not.toBeNull()
    expect(Number(lh![1]) / Number(lh![2])).toBeGreaterThanOrEqual(1.35)
  })

  it('never shrinks the root or body font size below the 16px default', () => {
    for (const m of css.matchAll(/(?:^|[\s,}])(html|body|:root)\s*\{([^}]*)\}/g)) {
      expect(m[2], `${m[1]} sets a font-size`).not.toMatch(/font-size\s*:/)
    }
  })

  it('every focusable element gets a solid, visible focus outline in the ring colour', () => {
    expect(css).toMatch(/:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--ring\)/)
    expect(css).not.toContain('outline-ring/50')
  })

  it('honours prefers-reduced-motion globally', () => {
    const m = css.match(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n {2}\}/)
    expect(m, 'reduced-motion block').not.toBeNull()
    expect(m![1]).toMatch(/animation-duration:\s*0\.01ms !important/)
    expect(m![1]).toMatch(/transition-duration:\s*0\.01ms !important/)
    expect(m![1]).toMatch(/scroll-behavior:\s*auto !important/)
  })

  /** A field's edge is soft on purpose (owner 2026-12-22); a person who asks their system for contrast gets the 3:1 line. */
  it('gives fields the clear --input line when the system asks for more contrast', () => {
    const m = css.match(/@media \(prefers-contrast: more\)\s*\{([\s\S]*?)\n {2}\}/)
    expect(m, 'more-contrast block').not.toBeNull()
    expect(m![1]).toMatch(/--field-line:\s*var\(--input\)/)
    expect(m![1]).toMatch(/--field-line-box:\s*var\(--input\)/)
  })

  it('citation chips stay at the 13px floor', () => {
    for (const m of css.matchAll(/\.chat-citation(?:--block)?\s*\{([^}]*)\}/g)) {
      const size = m[1].match(/font-size:\s*([^;]+);/)
      if (size) expect(rem(size[1]) * 16).toBeGreaterThanOrEqual(13)
    }
  })
})
