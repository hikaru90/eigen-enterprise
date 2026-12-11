import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Voice input on every free-text field (plan/shared-memory-voice-agent-tools.md §2), held by
 * the source. The shared Input and Textarea carry dictation themselves (their own component
 * spec); this guard is for fields written as raw `<textarea>` / text `<input>` elements: a
 * component that has one must render the dictation control (`DictationField` around the
 * field, or `VoiceDictation` in its composer row) or be named below with the reason it has
 * none. A structural check of the markup (tag names and the static `type` attribute), not a
 * reading of what a field means.
 */

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '../../..')

/** Components with raw free-text fields and no dictation, each with why. */
const NO_DICTATION: Record<string, string> = {
  'src/routes/(nucleus)/settings/drive-storage/+page.svelte': 'bucket name, region, endpoint URL and access keys: credentials and identifiers, never spoken',
  'modules/calendar/ui/booking-pages.svelte': 'a booking page title, numbers, an IANA time zone and weekday times: short settings fields',
  'modules/calendar/ui/public-booking.svelte': 'a guest’s name and email address on the public booking page (no signed-in speech-to-text)',
  'src/lib/components/event-form/guest-picker.svelte': 'the guests field (shared by the call and calendar forms) filters members to pick as chips or takes an email address (search-as-filter)',
  'src/lib/components/email/owl-studio/owl-studio.svelte': 'CSS property values, HTML attribute names/values, raw HTML and a layer rename in the visual builder: code and short labels; the email copy is edited in the canvas',
  'src/routes/(nucleus)/m/email/marketing/design/+page.svelte': 'a saved section’s raw HTML: code (its name and description are shared Inputs with dictation)',
  'src/lib/components/email/owl-studio/search-combobox.svelte': 'a search box that filters a picker list (search-as-filter)',
  'src/routes/(nucleus)/settings/sign-in-apps/+page.svelte': 'OAuth client IDs and a tenant ID: credentials and identifiers, never spoken',
  'modules/calls/ui/agenda-field.svelte': 'agenda rows: a short item title and its minutes, edited row by row; the call notes (shared Textarea) take dictation',
  'src/lib/core-modules/email/inbox/ui/recipient-input.svelte': 'recipient chips: email addresses picked from suggestions (search-as-filter)',
  'modules/website/components/app-build-form.svelte': 'shell commands, a port variable and a directory: code',
  'src/lib/components/assistant/growing-field.svelte': 'the bare text field of the assistant: the bar and the chat view that use it render the mic next to it',
  'src/lib/components/assistant/run-title-editor.svelte': 'inline rename that saves on blur: tapping a mic would end the edit',
  'src/lib/components/auth-code-step.svelte': 'one-time sign-in code',
  'src/lib/components/domains/domain-buy.svelte': 'domain names and the registrant’s legal contact record (addresses, phone)',
  'src/lib/components/domains/domain-connect.svelte': 'a domain name',
  'modules/domains/components/domain-section.svelte': 'a hostname label (www, shop)',
  'modules/drive/components/csv-editor.svelte': 'spreadsheet cells in a grid',
  'modules/drive/components/drive-browser.svelte': 'search-as-filter by file name',
  'src/lib/components/provider-onboarding.svelte': 'model ids and routing rules; runs before any speech-to-text exists',
  'src/lib/components/welcome-wizard.svelte': 'first-run identity and mail keys, before an AI provider (and so speech-to-text) is set up',
  'modules/drive/office/pdf/pdf-viewer.svelte': 'page number and find-in-document',
  'modules/drive/office/xlsx/cond-format-panel.svelte': 'rule values, formulas and cell ranges',
  'modules/drive/office/xlsx/find-dialog.svelte': 'find-in-workbook and replacement text (search-as-filter)',
  'modules/drive/office/xlsx/name-manager-dialog.svelte': 'defined names and the formulas they refer to',
  'modules/drive/office/xlsx/page-setup-dialog.svelte': 'print area and repeat-row ranges, scale numbers',
  'modules/drive/office/xlsx/table-bar.svelte': 'a table name and its cell range',
  'modules/drive/office/xlsx/table-dialog.svelte': 'a cell range',
  'modules/drive/office/xlsx/drawing-overlay.svelte':
    'inline editing of a shape’s text in place that saves on blur: tapping a mic would end the edit (the comment panel takes dictation)',
  'modules/drive/office/xlsx/sheet-grid.svelte': 'spreadsheet cells and formulas in a grid',
  'modules/drive/office/xlsx/xlsx-editor.svelte': 'the formula bar (cell content and formulas) and sheet-tab names',
  'modules/drive/office/pptx/pptx-viewer.svelte':
    'speaker notes commit on change after taking the deck’s edit lock on focus; a dictated insert does not go through that flow yet (follow-up)',
  'modules/brand/routes/brand/editor/[setId]/+page.svelte': 'design token values (colours, sizes, font names)',
  'modules/brand/ui/guide/ruled-lines.svelte': 'one short line per row on the ruled page (a contribution, a cause), Enter starts the next: the longer answers of the guide (guide-area, the statement) take dictation',
  'modules/brand/ui/guide/pages/value-list.svelte': 'one value word added to the list',
  'modules/brand/ui/guide/pages/top-values.svelte': 'a value name and two short lines per card (follow-up: dictation in the value cards)',
  'modules/brand/routes/brand/extract/source-options.svelte': 'a web address (www.example.com)',
  'modules/brand/routes/brand/extract/specimen-mini.svelte': 'a type specimen preview, not a form',
  'modules/messages/routes/messages/+page.svelte':
    'the inline group-chat rename (a short name, Escape cancels), like the run title editor; the composers are their own components with dictation',
  'modules/module-hub/routes/contribute/modules/+page.svelte': 'search-as-filter by module id or name',
  'src/routes/(nucleus)/m/email/layouts/[id]/+page.svelte': 'MJML/HTML layout source code',
  'src/routes/(nucleus)/m/email/marketing/lists/[id]/+page.svelte': 'CSV import of addresses',
  'src/routes/(nucleus)/settings/backups/+page.svelte': 'storage endpoint, region, bucket, keys and the recovery code',
  'src/routes/(nucleus)/settings/backups/restore/[snapshot]/+page.svelte': 'a restore target name typed to confirm',
  'src/routes/invite/+page.svelte': 'accepting an invite happens before sign-in: no member to transcribe for',
  'modules/brand/specimen/Specimen.svelte': 'a component specimen sheet, not a form',
  'modules/contacts/ui/pipeline-board.svelte':
    'table cells that save on change; the contact form (shared Input/Textarea) takes dictation for the same fields',
}

/** The dictation stack itself and the primitives (covered by dictation-field.svelte.spec.ts). */
const OWN = new Set([
  'src/lib/voice/voice-dictation.svelte',
  'src/lib/voice/dictation-field.svelte',
  'src/lib/components/ui/input/input.svelte',
  'src/lib/components/ui/textarea/textarea.svelte',
])

function svelteFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) {
      if (name === 'node_modules' || name === 'paraglide') continue
      out.push(...svelteFiles(full))
    } else if (name.endsWith('.svelte') && !name.includes('test-harness')) {
      out.push(full)
    }
  }
  return out
}

/** Blank out <script>/<style> bodies and comments so only markup is read. */
function markupOnly(source: string): string {
  return source
    .replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(<(script|style)\b[^>]*>)([\s\S]*?)(<\/\2>)/g, (_m, open, _n, body, close) => open + body.replace(/[^\n]/g, ' ') + close)
}

/** The attribute text of the tag opening at `start` (quotes and `{…}` skipped for the `>`). */
function tagText(markup: string, start: number): string {
  let depth = 0
  let quote: string | null = null
  for (let i = start + 1; i < markup.length; i++) {
    const c = markup[i]
    if (quote) {
      if (c === '\\') i++
      else if (c === quote) quote = null
      continue
    }
    if (depth === 0 && (c === '"' || c === "'")) quote = c
    else if (c === '{') depth++
    else if (c === '}') depth--
    else if (c === '>' && depth === 0) return markup.slice(start, i + 1)
  }
  throw new Error(`dictation-coverage: unterminated tag at offset ${start}`)
}

/** Raw elements a person types free text into: textareas, and inputs typed text (or untyped). */
export function freeTextFields(source: string): string[] {
  const markup = markupOnly(source)
  const found: string[] = []
  for (const m of markup.matchAll(/<(textarea|input)\b/g)) {
    const tag = tagText(markup, m.index)
    if (/\breadonly\b/.test(tag) && !/\breadonly=\{/.test(tag)) continue
    if (m[1] === 'textarea') {
      found.push(tag)
      continue
    }
    if (/\{\.\.\.[^}]*\}/.test(tag) && !/\btype=/.test(tag)) continue // spread: typed by its caller
    const type = /\btype=(?:"([^"]*)"|'([^']*)'|\{)/.exec(tag)
    if (!type) found.push(tag)
    else if (type[0].endsWith('{')) found.push(tag) // decided at run time: it can be text
    else if ((type[1] ?? type[2]) === 'text') found.push(tag)
  }
  return found
}

function rendersDictation(source: string): boolean {
  const markup = markupOnly(source)
  return /<(?:VoiceDictation|DictationField)\b/.test(markup)
}

describe('dictation coverage of raw free-text fields', () => {
  const files = [...svelteFiles(path.join(repo, 'src')), ...svelteFiles(path.join(repo, 'modules'))]
    .map((f) => path.relative(repo, f).split(path.sep).join('/'))
    .filter((f) => !OWN.has(f))
  const withFields = files.filter((f) => freeTextFields(readFileSync(path.join(repo, f), 'utf-8')).length > 0)

  it('finds the raw fields it guards (the scan reads markup)', () => {
    expect(freeTextFields('<textarea bind:value></textarea><input type="email" /><input bind:value={x} /><input type="checkbox" />')).toHaveLength(2)
    expect(freeTextFields('<script>const t = "<textarea>"</script><input type={kind} />')).toHaveLength(1)
    expect(freeTextFields('<textarea readonly>key</textarea>')).toHaveLength(0)
    expect(withFields.length).toBeGreaterThan(10)
  })

  it('every component with a raw free-text field renders dictation or says why not', () => {
    const missing = withFields.filter(
      (f) => !(f in NO_DICTATION) && !rendersDictation(readFileSync(path.join(repo, f), 'utf-8')),
    )
    expect(missing).toEqual([])
  })

  it('every exemption is still real: the file exists, has raw free-text fields and no dictation', () => {
    const stale = Object.keys(NO_DICTATION).filter(
      (f) => !withFields.includes(f) || rendersDictation(readFileSync(path.join(repo, f), 'utf-8')),
    )
    expect(stale).toEqual([])
  })
})
