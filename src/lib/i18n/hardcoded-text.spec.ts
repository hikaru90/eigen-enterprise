import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { findHardcodedText } from './hardcoded-text'
import { translatedFiles } from './translated-scope'

/**
 * Text that stays as written in every language: brand and product names,
 * symbols. Exact trimmed strings only; anything a person reads as a sentence or
 * label belongs in messages/{en,de}.json.
 */
const UNTRANSLATABLE = new Set([
  'eigenEnterprise',
  'GitHub Copilot',
  // A token-format sample in a placeholder, not words.
  'github_pat_…',
])

describe('findHardcodedText', () => {
  it('flags text nodes with letters and literal read attributes, nothing else', () => {
    const source = `<script>const label = 'Not template text'</script>
<div class="flex gap-2" data-x="word">
  <p>Hello there</p>
  <p>{m.greeting()}</p>
  <span>· 42 →</span>
  <input placeholder="Your name" aria-label={m.name_label()} />
  <button title="Close" aria-label="Close dialog">×</button>
  <Comp label="Prop text" />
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
})

describe('translated surfaces have no hard-coded person-visible text (wish 42cd9784)', () => {
  const files = translatedFiles(process.cwd())

  it('covers the listed scopes', () => {
    expect(files.length).toBeGreaterThan(100)
    expect(files).toContain('src/routes/login/+page.svelte')
    expect(files).not.toContain('src/lib/components/app-shell.svelte')
  })

  it.each(files)('%s', (file) => {
    const hits = findHardcodedText(readFileSync(file, 'utf8'), UNTRANSLATABLE).map(
      (h) => `${file}:${h.line} ${h.kind === 'attribute' ? `${h.attribute}="${h.text}"` : h.text}`,
    )
    expect(hits).toEqual([])
  })
})

/** Key prefixes whose German must be complete; extend with each translated area. */
const COMPLETE_PREFIXES = ['ui_', 'auth_', 'welcome_', 'modules_']

describe('every English message of a translated area has its German one', () => {
  const en = JSON.parse(readFileSync('messages/en.json', 'utf8')) as Record<string, string>
  const de = JSON.parse(readFileSync('messages/de.json', 'utf8')) as Record<string, string>
  const params = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((p) => p[1]).sort()

  it.each(COMPLETE_PREFIXES)('%s', (prefix) => {
    const keys = Object.keys(en).filter((k) => k.startsWith(prefix))
    expect(keys.length).toBeGreaterThan(0)
    expect(keys.filter((k) => typeof de[k] !== 'string' || de[k].trim() === '')).toEqual([])
    expect(keys.filter((k) => params(en[k]!).join() !== params(de[k]!).join())).toEqual([])
  })
})
