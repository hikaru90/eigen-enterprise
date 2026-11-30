/**
 * The design-system component set (phase brand-picker, B4 §3.4): the ONE
 * explicit list of what the chosen style drives, and the pure helpers the
 * `/brand/system` view uses to render it in the active visual set's tokens.
 *
 * Every entry names the shadcn component under `src/lib/components/ui/` that
 * renders it — the view composes the app's own components, never parallel
 * look-alikes, so what the view shows is what the console shows.
 */

import { accessibleTokens, toCssText } from '$lib/brand-theme/emitter'
import { withFontFallbacks } from '$lib/brand-theme/font-stack'

export type ComponentGroup =
  'actions' | 'forms' | 'surfaces' | 'navigation' | 'data' | 'foundations'

export type ComponentEntry = {
  id: string
  label: string
  group: ComponentGroup
  /** The app's shadcn component(s) under src/lib/components/ui/ that render it (empty = pure tokens). */
  uses: readonly string[]
  /** The variants/states the view must show. */
  variants: readonly string[]
}

export const BUTTON_VARIANTS = ['default', 'secondary', 'outline', 'ghost', 'destructive'] as const
export const BUTTON_SIZES = ['sm', 'default', 'lg'] as const

export const COMPONENT_SET: readonly ComponentEntry[] = [
  {
    id: 'button',
    label: 'Buttons',
    group: 'actions',
    uses: ['button'],
    variants: [...BUTTON_VARIANTS, ...BUTTON_SIZES.map((s) => `size:${s}`), 'disabled'],
  },
  {
    id: 'input',
    label: 'Input',
    group: 'forms',
    uses: ['input', 'label'],
    variants: ['default', 'disabled'],
  },
  {
    id: 'textarea',
    label: 'Textarea',
    group: 'forms',
    uses: ['textarea', 'label'],
    variants: ['default'],
  },
  {
    id: 'select',
    label: 'Select',
    group: 'forms',
    uses: ['select', 'label'],
    variants: ['closed'],
  },
  {
    id: 'checkbox-switch',
    label: 'Checkbox & switch',
    group: 'forms',
    uses: ['checkbox', 'switch', 'label'],
    variants: ['checked', 'unchecked'],
  },
  { id: 'card', label: 'Card', group: 'surfaces', uses: ['card'], variants: ['default'] },
  {
    id: 'badge',
    label: 'Badges',
    group: 'surfaces',
    uses: ['badge'],
    variants: ['default', 'secondary', 'outline', 'destructive'],
  },
  {
    id: 'alert',
    label: 'Alerts',
    group: 'surfaces',
    uses: ['alert'],
    variants: ['default', 'destructive'],
  },
  {
    id: 'dialog',
    label: 'Dialog',
    group: 'surfaces',
    uses: ['dialog', 'button'],
    variants: ['open (static preview)'],
  },
  { id: 'tabs', label: 'Tabs', group: 'navigation', uses: ['tabs'], variants: ['default'] },
  {
    id: 'nav',
    label: 'Nav bar',
    group: 'navigation',
    uses: ['button', 'breadcrumb'],
    variants: ['current', 'idle'],
  },
  { id: 'table', label: 'Table', group: 'data', uses: ['table', 'badge'], variants: ['default'] },
  {
    id: 'typography',
    label: 'Typography scale',
    group: 'foundations',
    uses: [],
    variants: ['display', 'h1', 'h2', 'h3', 'h4', 'body', 'small', 'mono'],
  },
  { id: 'colors', label: 'Colour roles', group: 'foundations', uses: [], variants: ['swatches'] },
  {
    id: 'radius',
    label: 'Radius',
    group: 'foundations',
    uses: [],
    variants: ['sm', 'md', 'lg', 'xl'],
  },
  { id: 'shadow', label: 'Shadow', group: 'foundations', uses: [], variants: ['1', '2', '3'] },
]

export type TypeStep = {
  id: 'display' | 'h1' | 'h2' | 'h3' | 'h4' | 'body' | 'small' | 'mono'
  label: string
  /** Which font role sets it. */
  font: 'display' | 'sans' | 'mono'
  /** Tailwind classes (size/weight/leading) — the font comes from the role utility. */
  className: string
  /** The HTML element the step renders as. */
  tag: 'p' | 'h1' | 'h2' | 'h3' | 'h4' | 'code'
}

export const TYPE_SCALE: readonly TypeStep[] = [
  {
    id: 'display',
    label: 'Display',
    font: 'display',
    tag: 'p',
    className: 'text-5xl leading-none tracking-tight',
  },
  {
    id: 'h1',
    label: 'Heading 1',
    font: 'display',
    tag: 'h1',
    className: 'text-4xl leading-tight tracking-tight',
  },
  { id: 'h2', label: 'Heading 2', font: 'display', tag: 'h2', className: 'text-3xl leading-tight' },
  { id: 'h3', label: 'Heading 3', font: 'sans', tag: 'h3', className: 'text-xl font-semibold' },
  { id: 'h4', label: 'Heading 4', font: 'sans', tag: 'h4', className: 'text-base font-semibold' },
  { id: 'body', label: 'Body', font: 'sans', tag: 'p', className: 'text-sm leading-relaxed' },
  {
    id: 'small',
    label: 'Small',
    font: 'sans',
    tag: 'p',
    className: 'text-xs text-muted-foreground',
  },
  { id: 'mono', label: 'Mono', font: 'mono', tag: 'code', className: 'text-sm' },
]

/** Background roles and the foreground each pairs with (null = a line/surface role). */
export const COLOR_ROLES: readonly { role: string; on: string | null }[] = [
  { role: 'background', on: 'foreground' },
  { role: 'card', on: 'card-foreground' },
  { role: 'popover', on: 'popover-foreground' },
  { role: 'primary', on: 'primary-foreground' },
  { role: 'secondary', on: 'secondary-foreground' },
  { role: 'muted', on: 'muted-foreground' },
  { role: 'accent', on: 'accent-foreground' },
  { role: 'destructive', on: null },
  { role: 'border', on: null },
  { role: 'input', on: null },
  { role: 'ring', on: null },
]

export const RADIUS_SAMPLES = ['sm', 'md', 'lg', 'xl'] as const
export const SHADOW_SAMPLES = ['--shadow-1', '--shadow-2', '--shadow-3'] as const

// ---------------------------------------------------------------------------
// Scoped token CSS (the page-local light/dark switch)
// ---------------------------------------------------------------------------

export const SYSTEM_SCOPE_ATTR = 'data-system-theme'

/**
 * The doubled attribute gives specificity (0,2,0): the dark scope carries the
 * `.dark` class (so shadcn `dark:` utilities fire inside it), and the app's
 * own unlayered `.dark { --primary: … }` block (0,1,0) must not beat the
 * brand's dark tokens on that same element.
 */
function scopeSelector(mode: 'light' | 'dark'): string {
  return `[${SYSTEM_SCOPE_ATTR}][${SYSTEM_SCOPE_ATTR}='${mode}']`
}

/**
 * The active set's tokens re-declared on the view's own area so its light/dark
 * switch is page-scoped (independent of the app theme): light =
 * cssVars, dark = cssVars overlaid with darkCssVars (a set without dark tokens
 * shows its light tokens in both). Same emitter and the same AA contrast
 * correction (accessibleTokens) as the global :root override, so the view
 * shows what the app paints.
 */
export function systemScopeCss(
  cssVars: Record<string, string>,
  darkCssVars: Record<string, string> | null,
): string {
  const tokens = accessibleTokens(cssVars, darkCssVars)
  const light = withFontFallbacks(tokens.light)
  const dark = withFontFallbacks({ ...tokens.light, ...(tokens.dark ?? {}) })
  return (
    toCssText({ ...light, 'color-scheme': 'light' }, scopeSelector('light')) +
    toCssText({ ...dark, 'color-scheme': 'dark' }, scopeSelector('dark'))
  )
}
