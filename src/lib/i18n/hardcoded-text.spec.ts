import { describe, expect, it } from 'vitest'
import { findHardcodedText } from '../../../contracts/sdk/i18n-scan/hardcoded-text.ts'
import { findHardcodedScriptText } from '../../../contracts/sdk/i18n-scan/hardcoded-ts-text.ts'
import { formatHit, germanHits, svelteHits, tsHits } from './i18n-scan'
import { isExcluded, translatedFiles, uiTsFiles } from './translated-scope'

describe('findHardcodedText', () => {
  it('flags text nodes with letters and literal read attributes, nothing else', () => {
    const source = `<script>const label = 'Not template text'</script>
<div class="flex gap-2" data-x="word">
  <p>Hello there</p>
  <p>{m.greeting()}</p>
  <span>· 42 →</span>
  <input placeholder="Your name" aria-label={m.name_label()} />
  <button title="Close" aria-label="Close dialog">×</button>
</div>
<style>.a { content: 'x' }</style>`
    expect(findHardcodedText(source)).toEqual([
      { kind: 'text', text: 'Hello there', line: 3 },
      { kind: 'attribute', attribute: 'placeholder', text: 'Your name', line: 6 },
      { kind: 'attribute', attribute: 'title', text: 'Close', line: 7 },
      { kind: 'attribute', attribute: 'aria-label', text: 'Close dialog', line: 7 },
    ])
  })

  it('lets allowlisted names through', () => {
    expect(findHardcodedText('<span>GitHub</span><b>Sign in</b>', new Set(['GitHub']))).toEqual([
      { kind: 'text', text: 'Sign in', line: 1 },
    ])
  })

  it('flags alt, literal or rendered', () => {
    expect(
      findHardcodedText(
        `<img alt="Company logo" src="a.png" />\n<img alt="" />\n<img alt={m.logo()} />`,
      ),
    ).toEqual([{ kind: 'attribute', attribute: 'alt', text: 'Company logo', line: 1 }])
    expect(findHardcodedText(`<img alt={big ? 'Large logo' : m.logo()} />`)).toEqual([
      { kind: 'attribute', attribute: 'alt', text: 'Large logo', line: 1 },
    ])
  })

  it('flags read props on components, literal or rendered; not on elements, not other props', () => {
    const source = `<Comp label="Prop text" variant="ghost" />
<Dialog title={'Delete?'} confirmLabel="Delete" cancelLabel={m.cancel()} />
<Ui.Field description={busy ? 'Saving…' : 'Saved'} aria-label="Field" />
<Empty emptyText="Nothing here" href="/x" class="flex" />
<option label="An element attribute">x1</option>
<Comp label={item.name} title={\`\${n}\`} />`
    expect(findHardcodedText(source)).toEqual([
      { kind: 'prop', attribute: 'label', text: 'Prop text', line: 1 },
      { kind: 'attribute', attribute: 'title', text: 'Delete?', line: 2 },
      { kind: 'prop', attribute: 'confirmLabel', text: 'Delete', line: 2 },
      { kind: 'prop', attribute: 'description', text: 'Saving…', line: 3 },
      { kind: 'prop', attribute: 'description', text: 'Saved', line: 3 },
      { kind: 'attribute', attribute: 'aria-label', text: 'Field', line: 3 },
      { kind: 'prop', attribute: 'emptyText', text: 'Nothing here', line: 4 },
      { kind: 'text', text: 'x1', line: 5 },
    ])
  })

  it('scans the children of components as template', () => {
    expect(
      findHardcodedText(`<Button>Save</Button><Card><p>{m.x()}</p><Tip text="Hint" /></Card>`),
    ).toEqual([
      { kind: 'text', text: 'Save', line: 1 },
      { kind: 'prop', attribute: 'text', text: 'Hint', line: 1 },
    ])
  })

  it('flags literals rendered directly in {…}: strings, template literals, conditional and logical branches', () => {
    const source = `<p>{'Plain words'}</p>
<p>{\`\${count} items\`}</p>
<p>{busy ? 'Saving…' : m.save()}</p>
<p>{name || 'Unnamed'}</p>
<p>{name ?? \`No \${kind}\`}</p>
<p>{open && 'Open'}</p>
<p>{\`\${ok ? 'Yes' : 'No'}\`}</p>`
    expect(findHardcodedText(source).map((h) => [h.kind, h.text, h.line])).toEqual([
      ['expression', 'Plain words', 1],
      ['expression', '… items', 2],
      ['expression', 'Saving…', 3],
      ['expression', 'Unnamed', 4],
      ['expression', 'No …', 5],
      ['expression', 'Open', 6],
      ['expression', 'Yes', 7],
      ['expression', 'No', 7],
    ])
  })

  it('does not flag literals that are code: call arguments, keys, comparisons, attributes, directives', () => {
    const source = `<p>{format(date, 'long')}</p>
<p>{labels['open']}</p>
<p>{status === 'done' ? m.done() : m.open()}</p>
<p>{\`\${a}-\${b}\`}</p>
<p>{' · '}</p>
<a href={'/settings'} class={active ? 'font-bold' : 'font-normal'}>{m.go()}</a>
<span style:box-shadow={x ? 'inset 0 0 0 1px red' : undefined} class:hidden={mode === 'compact'}></span>
<Comp variant={big ? 'large' : 'small'} onclick={() => run('Hello')} />
{#if kind === 'person'}{m.person()}{/if}
{@html '<style>x</style>'}`
    expect(findHardcodedText(source)).toEqual([])
  })

  it('skips code elements: <code>, <pre>, <kbd>, <samp>', () => {
    const source = `<code>{'{{ name }}'}</code><pre>{\`GET /api\`}</pre><kbd>Ctrl</kbd><samp>Error text</samp><p>Real words</p>`
    expect(findHardcodedText(source)).toEqual([{ kind: 'text', text: 'Real words', line: 1 }])
  })

  it('skips the kit\'s Kbd like <kbd> (it renders one): <Kbd>, <Kbd.Root>', () => {
    const source = `<Kbd>Esc</Kbd> <Kbd.Root>Shift+Enter</Kbd.Root><p>Real words</p>`
    expect(findHardcodedText(source)).toEqual([{ kind: 'text', text: 'Real words', line: 1 }])
  })

  it('flags read object properties in the <script> blocks with file line numbers', () => {
    const source = `<script lang="ts">
  const tabs = [
    { id: 'a', label: 'Overview' },
    { id: 'b', label: m.tab_b(), href: 'x' },
  ]
</script>
<p>{m.x()}</p>`
    expect(findHardcodedText(source)).toEqual([
      { kind: 'property', attribute: 'label', text: 'Overview', line: 3 },
    ])
  })
})

describe('findHardcodedScriptText', () => {
  it('flags literals on read properties, including conditional and logical branches', () => {
    const source = `export const items = [
  { id: 'all', label: 'All time', title: m.all() },
  { description: busy ? 'Working' : m.idle(), hint: x || 'Try again', cta: \`Open \${n}\` },
  { 'placeholder': 'Search' as const, blurb: ('Short') satisfies string },
]`
    expect(findHardcodedScriptText(source).map((h) => [h.attribute, h.text, h.line])).toEqual([
      ['label', 'All time', 2],
      ['description', 'Working', 3],
      ['hint', 'Try again', 3],
      ['cta', 'Open …', 3],
      ['placeholder', 'Search', 4],
      ['blurb', 'Short', 4],
    ])
  })

  it('leaves code alone: other properties, call arguments, comparisons, keys, types, symbols', () => {
    const source = `type T = { label: 'Literal type' }
const a = { id: 'label', kind: 'Some kind', label: format('Hello'), title: name }
const b = { label: x === 'done' ? m.a() : m.b(), title: '—', description: '' }
const c = { [\`label\`]: 'x' }
call('label', 'Words here')`
    expect(findHardcodedScriptText(source)).toEqual([])
  })

  it('lets allowlisted text through', () => {
    expect(
      findHardcodedScriptText(
        `const l = [{ label: 'English' }, { label: 'Deutsch' }]`,
        new Set(['English', 'Deutsch']),
      ),
    ).toEqual([])
  })
})

describe('repo-wide scope', () => {
  it('excludes only paths no person sees', () => {
    expect(isExcluded('src/lib/paraglide/messages.js')).toBe(true)
    expect(isExcluded('src/routes/(nucleus)/e2e-harness/records/+page.svelte')).toBe(true)
    expect(isExcluded('contracts/fixtures/x/ui/a.svelte')).toBe(true)
    expect(isExcluded('src/lib/table/sortable-head-harness.svelte')).toBe(true)
    expect(isExcluded('src/lib/components/records/spec-fixtures.ts')).toBe(true)
    expect(isExcluded('src/lib/components/app-shell.svelte')).toBe(false)
    expect(isExcluded('src/routes/login/+page.svelte')).toBe(false)
  })

  const files = translatedFiles(process.cwd())
  const tsFiles = uiTsFiles(process.cwd())

  it('covers every Svelte file in the app and the UI TypeScript', () => {
    expect(files.length).toBeGreaterThan(300)
    expect(files).toContain('src/routes/login/+page.svelte')
    expect(files).toContain('src/lib/components/app-shell.svelte')
    expect(files.some((f) => f.startsWith('src/lib/paraglide/'))).toBe(false)
    expect(tsFiles).toContain('src/lib/shell/area-nav.ts')
    expect(
      tsFiles.some((f) => f.startsWith('src/lib/server/') || f.startsWith('src/lib/kernel/')),
    ).toBe(false)
  })

  describe('Svelte files have no hard-coded person-visible text', () => {
    it.each(files)('%s', (file) => {
      expect(svelteHits(process.cwd(), file).map(formatHit)).toEqual([])
    })
  })

  describe('UI TypeScript has no hard-coded person-visible text', () => {
    it.each(tsFiles)('%s', (file) => {
      expect(tsHits(process.cwd(), file).map(formatHit)).toEqual([])
    })
  })
})

describe('every English message has its German one', () => {
  it('with the same {params}', () => {
    expect(germanHits(process.cwd()).map(formatHit)).toEqual([])
  })
})
