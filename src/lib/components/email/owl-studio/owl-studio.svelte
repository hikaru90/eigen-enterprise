<script lang="ts" module>
  import type { OwlIssue, OwlSlot } from '../../../core-modules/email/platform/templates/owl/format'
  import type { OwlStudioSection } from './section-library.svelte'

  /** What a compile of the current doc gives the builder (the preview API's owl answer). */
  export type OwlStudioPreview = {
    html: string
    issues: OwlIssue[]
    sectionSlots: Record<string, OwlSlot[]>
    sectionHtml: Record<string, string>
  }
  export type OwlDevice = 'desktop' | 'mobile'
  type Box = { x: number; y: number; w: number; h: number }
</script>

<script lang="ts">
  import ArrowDown from '@lucide/svelte/icons/arrow-down'
  import ArrowUp from '@lucide/svelte/icons/arrow-up'
  import Bold from '@lucide/svelte/icons/bold'
  import Copy from '@lucide/svelte/icons/copy'
  import LinkIcon from '@lucide/svelte/icons/link'
  import Plus from '@lucide/svelte/icons/plus'
  import Sparkles from '@lucide/svelte/icons/sparkles'
  import Square from '@lucide/svelte/icons/square'
  import Trash2 from '@lucide/svelte/icons/trash-2'
  import type { Snippet } from 'svelte'
  import { onMount, tick, untrack } from 'svelte'
  import { Button } from '$lib/components/ui/button'
  import * as Dialog from '$lib/components/ui/dialog'
  import * as Empty from '$lib/components/ui/empty'
  import { Input } from '$lib/components/ui/input'
  import * as Popover from '$lib/components/ui/popover'
  import { Textarea } from '$lib/components/ui/textarea'
  import { Heading, Text } from '$lib/components/ui/typography'
  import { m } from '$lib/paraglide/messages.js'
  import { OWL } from '../../../core-modules/email/platform/templates/owl/format'
  import { withGround } from '../../../core-modules/email/platform/templates/owl/ground'
  import { editableSource, editText, textHostOf, type TextEdit, type TextEditResult } from '../../../core-modules/email/platform/templates/owl/inline-edit'
  import { findPreviewElByOwlId } from '../../../core-modules/email/platform/templates/owl/preview-outline'
  import { withSlotValues } from '../../../core-modules/email/platform/templates/owl/section-parts'
  import type { Ground } from '../../../core-modules/email/platform/templates/owl/sections'
  import { newSectionId, serializeOwlDoc, type OwlDoc, type OwlSection } from '../../../core-modules/email/platform/templates/owl/studio'
  import {
    applyInspectorPatch,
    applyShellInspectorPatch,
    elementInnerHtml,
    extractInspector,
    extractShellInspector,
    findSectionIdForOwlId,
    isOwlIdInShell,
    mintOwlDoc,
    mintOwlIdsInFragment,
    shellBackdropBackgroundColor,
    shellBackdropCrumb,
    shellCanvasColorSet,
    shellCanvasCrumb,
    stripSectionBackgroundColors,
    updateSectionHtml,
    updateShellHtml,
    type InspectorPatch,
    type InspectorSnapshot,
  } from '../../../core-modules/email/platform/templates/owl/studio-client'
  import { hasUnsubscribeLink, templateVariables } from '../../../core-modules/email/platform/templates/variables'
  import type { OwlStudioAsset } from './asset-picker.svelte'
  import ElementInspector from './element-inspector.svelte'
  import OwlAiDialog, { type OwlAiResult, type OwlAiTarget } from './owl-ai-dialog.svelte'
  import { endOwlAiSession, runOwlAi } from './run-ai'
  import SectionLibrary, { type SectionLook } from './section-library.svelte'
  import SectionPanel from './section-panel.svelte'

  /**
   * The email editor (approved 2026-12-30): the email itself in the middle, typed into where it stands; the sections
   * to add on the left as pictures; what can be changed about the selected section on the right, with everything by
   * hand (styles, attributes, HTML, content fields) folded away under it; one line at the bottom to change the email
   * in words. Every change goes through `setDoc`, which keeps the way back (undo) and tells the page, which saves.
   * The page brings the inbox lines above the email (`inbox`) and what is shown while no section is selected
   * (`email`), and renders the email (`compile`, the preview API).
   */
  let {
    doc: initialDoc,
    library,
    saved: initialSaved = [],
    assets: initialAssets = [],
    grounds = [],
    look,
    brandTokens,
    canEdit = false,
    aiEndpoint = null,
    name = '',
    subject = '',
    description = '',
    startWith = null,
    device = $bindable('desktop'),
    // eslint-disable-next-line no-useless-assignment -- bound: the page reads it
    history = $bindable({ undo: false, redo: false }),
    // eslint-disable-next-line no-useless-assignment -- bound: the page reads it
    issues = $bindable([]),
    compile,
    onchange,
    ontyping,
    onsubject,
    saveSection,
    inbox,
    email,
  }: {
    doc: OwlDoc
    library: OwlStudioSection[]
    /** The company's saved sections (key = the saved section's id), in the email design. */
    saved?: OwlStudioSection[]
    assets?: OwlStudioAsset[]
    /** The backgrounds a section may have (the design system's colour rules). */
    grounds?: Ground[]
    look: SectionLook
    brandTokens: Record<string, string>
    /** The owner or an admin: may change the email. Everybody else looks at it. */
    canEdit?: boolean
    /** The email's AI routes (…/emails/<id>/ai); null hides the AI. */
    aiEndpoint?: string | null
    name?: string
    subject?: string
    /** What the email is for (the AI's brief). */
    description?: string
    /** Writes the whole email from these words as soon as the editor is there. */
    startWith?: { description: string; pictures: string[] } | null
    device?: OwlDevice
    history?: { undo: boolean; redo: boolean }
    /** What the compiler found in the email. */
    issues?: OwlIssue[]
    compile: (doc: OwlDoc) => Promise<{ ok: true; preview: OwlStudioPreview } | { ok: false; error: string }>
    /** `by`: a person's change, or only ids the editor gave the elements. */
    onchange: (doc: OwlDoc, by: 'person' | 'editor') => void
    ontyping?: () => void
    onsubject?: (subject: string) => void
    /** Saves a section to the library (email.section_save); with `id`, updates that saved section. */
    saveSection?: (input: { id?: string; name: string; description: string; html: string }) => Promise<{ ok: true; section: OwlStudioSection } | { ok: false; error: string }>
    inbox: Snippet
    email: Snippet
  } = $props()

  let current = $state.raw<OwlDoc>(untrack(() => JSON.parse(JSON.stringify(initialDoc)) as OwlDoc))
  let savedSections = $state.raw<OwlStudioSection[]>(untrack(() => initialSaved))
  let assetList = $state.raw<OwlStudioAsset[]>(untrack(() => initialAssets))
  let preview = $state.raw<OwlStudioPreview | null>(null)
  let compileError = $state<string | null>(null)
  let selectedId = $state<string | null>(null)
  let selectedOwlId = $state<string | null>(null)

  const selected = $derived(current.sections.find((s) => s.id === selectedId) ?? null)
  const selectedIndex = $derived(current.sections.findIndex((s) => s.id === selectedId))
  const shellSelected = $derived(selectedOwlId !== null && isOwlIdInShell(current, selectedOwlId))
  const container = $derived(shellCanvasCrumb(current.shell))
  const backdrop = $derived(shellBackdropCrumb(current.shell))
  const backdropColor = $derived(shellBackdropBackgroundColor(current.shell) ?? undefined)
  const slots = $derived(selectedId ? (preview?.sectionSlots[selectedId] ?? []) : [])

  // ─── the email and the way back ─────────────────────────────────────────────

  /** Undo keeps whole emails: they are small, and a step back is then always exact. */
  const past: string[] = []
  const future: string[] = []
  const MOST_STEPS = 100
  let lastStep: string | null = null

  /** The one way the email changes. Changes with the same `step` in a row (typing in one field) are one step back. */
  function setDoc(next: OwlDoc, step: string | null = null, render = true) {
    if (step === null || step !== lastStep) {
      past.push(serializeOwlDoc(current))
      if (past.length > MOST_STEPS) past.shift()
    }
    lastStep = step
    future.length = 0
    history = { undo: true, redo: false }
    current = next
    onchange(next, 'person')
    if (render) schedule()
  }

  function travel(from: string[], to: string[]) {
    finishTyping()
    const doc = from.pop()
    if (doc === undefined) return
    to.push(serializeOwlDoc(current))
    lastStep = null
    current = JSON.parse(doc) as OwlDoc
    history = { undo: past.length > 0, redo: future.length > 0 }
    if (selectedId && !current.sections.some((s) => s.id === selectedId)) clearSelection()
    onchange(current, 'person')
    void recompile().then(refreshInspector)
  }
  export const undo = () => travel(past, future)
  export const redo = () => travel(future, past)

  let compileTimer: ReturnType<typeof setTimeout> | null = null
  let compileSeq = 0
  function schedule() {
    if (compileTimer) clearTimeout(compileTimer)
    compileTimer = setTimeout(() => void recompile(), 150)
  }

  /** Renders the email now (the page calls it when the subject or the test values change). */
  export async function recompile(): Promise<void> {
    if (compileTimer) clearTimeout(compileTimer)
    // Every element needs an id to be selectable; the browser gives them.
    const minted = mintOwlDoc(current)
    if (serializeOwlDoc(minted) !== serializeOwlDoc(current)) {
      current = minted
      onchange(minted, 'editor')
    }
    const mine = ++compileSeq
    const out = await compile(minted)
    // Only the newest render may paint: a slow earlier one must not overwrite it.
    if (mine !== compileSeq) return
    if (!out.ok) {
      compileError = out.error
      return
    }
    compileError = null
    preview = out.preview
    issues = out.preview.issues
    paint()
  }

  // ─── the email on screen ────────────────────────────────────────────────────

  const WIDTH: Record<OwlDevice, number> = { desktop: 700, mobile: 390 }
  /** Only in the editor: what can be typed into looks like it, an emptied text keeps its place. */
  const EDITOR_CSS = `<style>html,body{height:auto !important;overflow:hidden !important}[contenteditable]{outline:0 !important;cursor:text}[${OWL.slotType}="text"],[${OWL.slot}]:not([${OWL.slotType}]){cursor:text}[${OWL.slot}]:empty::before{content:attr(${OWL.slotLabel}) "…";opacity:.4}img{cursor:pointer}a{cursor:text}</style>`
  let frame = $state<HTMLIFrameElement | null>(null)
  let ready = $state(false)
  let paintedHead = ''
  let stage = $state(0)
  let emailHeight = $state(600)
  const frameWidth = $derived(WIDTH[device])
  const scale = $derived(stage > 0 ? Math.min(1, stage / frameWidth) : 1)

  /** The least change that makes `a` the same as `b`, so pictures stay loaded and nothing blinks. */
  function morph(a: Element, b: Element) {
    for (const n of a.getAttributeNames()) if (!b.hasAttribute(n)) a.removeAttribute(n)
    for (const n of b.getAttributeNames()) if (a.getAttribute(n) !== b.getAttribute(n)) a.setAttribute(n, b.getAttribute(n)!)
    // What is already there stays the same element, also when it moved: a picture that is loaded is not loaded again.
    const there: ChildNode[] = [...a.childNodes]
    const take = (fits: (n: ChildNode) => boolean) => {
      const at = there.findIndex(fits)
      return at < 0 ? null : there.splice(at, 1)[0]!
    }
    const wanted = [...b.childNodes]
    const same = wanted.map((to) => take((n) => n.isEqualNode(to)))
    const next = wanted.map((to, i) => {
      if (same[i]) return same[i]
      const from = to.nodeType === 1 ? take((n) => n.nodeName === to.nodeName) : null
      if (!from) return a.ownerDocument.importNode(to, true)
      morph(from as Element, to as Element)
      return from
    })
    if (next.length !== a.childNodes.length || next.some((n, i) => n !== a.childNodes[i])) a.replaceChildren(...next)
  }

  function paint() {
    const doc = frame?.contentDocument
    // While someone types, the email under the cursor stays as it is.
    if (!doc?.body || !ready || !preview || typing) return
    const next = new DOMParser().parseFromString(preview.html, 'text/html')
    const head = next.head.innerHTML + EDITOR_CSS
    if (head !== paintedHead) {
      doc.head.innerHTML = head
      paintedHead = head
    }
    morph(doc.body, next.body)
    for (const img of doc.images) if (!img.complete) img.addEventListener('load', measure, { once: true })
    measure()
  }

  function measure() {
    const body = frame?.contentDocument?.body
    if (!body) return
    const height = Math.max(120, Math.ceil(body.getBoundingClientRect().height))
    const grew = height !== emailHeight
    emailHeight = height
    draw()
    if (grew && performance.now() < showing) void tick().then(() => mark?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
  }

  let hoverBox = $state.raw<Box | null>(null)
  let sectionBox = $state.raw<Box | null>(null)
  let partBox = $state.raw<Box | null>(null)
  let hovered: Element | null = null
  /** An element pointed at in "Styles and HTML". */
  let pointedAt: string | null = null

  const boxOf = (el: Element | null | undefined): Box | null => {
    if (!el?.isConnected) return null
    const r = el.getBoundingClientRect()
    return r.width === 0 && r.height === 0 ? null : { x: r.left, y: r.top, w: r.width, h: r.height }
  }
  const roots = () => [...(frame?.contentDocument?.querySelectorAll(`[${OWL.role}="section"]`) ?? [])]
  const rootOf = (sectionId: string | null) => (sectionId ? (roots()[current.sections.findIndex((s) => s.id === sectionId)] ?? null) : null)
  function elementOf(owlId: string | null): Element | null {
    const body = frame?.contentDocument?.body
    if (!body || !owlId) return null
    return findPreviewElByOwlId(body, isOwlIdInShell(current, owlId) ? null : rootOf(selectedId), owlId)
  }

  function draw() {
    sectionBox = boxOf(rootOf(selectedId))
    partBox = boxOf(typing?.el ?? elementOf(pointedAt ?? selectedOwlId))
    hoverBox = boxOf(hovered)
  }

  function framed() {
    const doc = frame?.contentDocument
    if (!doc) return
    ready = true
    doc.addEventListener('mousemove', (e) => {
      const target = e.target as Element
      const root = target.closest?.(`[${OWL.role}="section"]`) ?? null
      const next = canEdit ? (textHostOf(target) ?? target.closest('img') ?? root) : null
      if (next === hovered) return
      hovered = next
      hoverBox = boxOf(next)
    })
    doc.addEventListener('mouseleave', leave)
    doc.addEventListener('dragstart', (e) => e.preventDefault())
    doc.addEventListener('submit', (e) => e.preventDefault())
    doc.addEventListener('click', clicked)
    doc.addEventListener('keydown', keys)
    new ResizeObserver(measure).observe(doc.body)
    void doc.fonts?.ready.then(measure)
    paint()
  }
  function leave() {
    hovered = null
    hoverBox = null
  }

  /** A click says what is meant: a text is typed into, a picture or a section is selected; nothing ever navigates. */
  function clicked(e: MouseEvent) {
    e.preventDefault()
    const target = e.target as Element
    if (!canEdit || typing?.el.contains(target)) return
    const marked = target.closest?.(`[${OWL.id}]`)
    if (!marked) return clearSelection()
    const root = target.closest(`[${OWL.role}="section"]`)
    const section = root ? current.sections[roots().indexOf(root)] : undefined
    const host = textHostOf(target)
    const owlId = (host ?? marked).getAttribute(OWL.id)!
    if (!section && !host && (owlId === container?.owlId || owlId === backdrop?.owlId || marked.tagName !== 'IMG')) return clearSelection()
    choose(section?.id ?? null, owlId)
    if (host) type(host, { x: e.clientX, y: e.clientY })
  }

  function keys(e: KeyboardEvent) {
    if (!canEdit || e.defaultPrevented) return
    const to = e.target as HTMLElement | null
    // A field has its own way back.
    if (to && (to.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(to.tagName))) return
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      if (e.shiftKey) redo()
      else undo()
    } else if (e.key === 'Escape' && (selectedId || selectedOwlId)) clearSelection()
  }

  // ─── selecting ──────────────────────────────────────────────────────────────

  let inspector = $state<{ refresh: () => void } | null>(null)
  const refreshInspector = () => inspector?.refresh()

  function choose(sectionId: string | null, owlId: string | null) {
    if (sectionId !== selectedId || owlId !== selectedOwlId) lastStep = null
    selectedId = sectionId
    selectedOwlId = owlId
    pointedAt = null
    draw()
  }
  export function clearSelection() {
    finishTyping()
    choose(null, null)
  }
  let mark = $state<HTMLElement | null>(null)
  /** Until then a picture that finishes loading may still move what is being shown. */
  let showing = 0
  async function chooseAndShow(sectionId: string | null, owlId: string | null) {
    choose(sectionId, owlId)
    await tick()
    mark?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    showing = performance.now() + 1000
  }
  /** Goes to a place in the email (a finding of the check before sending, a compiler issue). */
  export function show(at: { sectionId?: string | null; owlId: string | null }) {
    finishTyping()
    const sectionId = at.sectionId ?? (at.owlId ? findSectionIdForOwlId(current, at.owlId) : null)
    void chooseAndShow(sectionId, at.owlId)
  }
  /** The two surfaces around the sections: their colours are under "Styles and HTML". */
  export function selectSurface(which: 'container' | 'backdrop') {
    const crumb = which === 'container' ? container : backdrop
    if (!crumb) return
    byHand = true
    choose(null, crumb.owlId)
  }

  function read(owlId: string | null): InspectorSnapshot | null {
    if (!owlId) return null
    if (isOwlIdInShell(current, owlId)) return extractShellInspector(current.shell, owlId)
    const section = sectionWith(owlId)
    return section ? extractInspector(section.html, owlId) : null
  }
  /** The selected section first: an id can be in more than one. */
  function sectionWith(owlId: string): OwlSection | null {
    if (selected?.html.includes(`${OWL.id}="${owlId}"`)) return selected
    const id = findSectionIdForOwlId(current, owlId)
    return current.sections.find((s) => s.id === id) ?? null
  }

  // ─── changing an element ────────────────────────────────────────────────────

  function patchElement(owlId: string, patch: InspectorPatch, step: string | null = null, render = true) {
    if (isOwlIdInShell(current, owlId)) {
      // Another container colour: section fills that only repeated the old one go, so the new one shows everywhere.
      const old =
        container?.owlId === owlId && patch.styleRows?.some((r) => r.prop.trim().toLowerCase() === 'background-color')
          ? shellCanvasColorSet(current.shell, owlId)
          : null
      const shell = applyShellInspectorPatch(current.shell, owlId, patch)
      if (shell === null) return
      const next = updateShellHtml(current, shell)
      setDoc(old ? { ...next, sections: next.sections.map((s) => ({ ...s, html: stripSectionBackgroundColors(s.html, old) })) } : next, step, render)
      return
    }
    const section = sectionWith(owlId)
    const html = section ? applyInspectorPatch(section.html, owlId, patch) : null
    if (section && html !== null) setDoc(updateSectionHtml(current, section.id, html), step, render)
  }
  function patchByHand(owlId: string, patch: InspectorPatch) {
    patchElement(owlId, patch)
    refreshInspector()
  }

  /** Sets (or, with null, clears) a content field, per element, so two copies of a section stay independent. */
  function setSlot(owlId: string, value: string | boolean | null, step: string | null = `slot:${owlId}`, render = true) {
    const slotValues = { ...current.slotValues }
    if (value === null) delete slotValues[owlId]
    else slotValues[owlId] = value
    setDoc({ ...current, slotValues }, step, render)
  }
  function setAttribute(owlId: string, attribute: string, value: string) {
    const rows = read(owlId)?.attrRows
    if (!rows) return
    patchElement(owlId, { attrRows: rows.some((r) => r.name === attribute) ? rows.map((r) => (r.name === attribute ? { ...r, value } : r)) : [...rows, { name: attribute, value }] }, `${attribute}:${owlId}`)
    refreshInspector()
  }
  export function setPreheader(value: string) {
    setDoc({ ...current, preheader: value }, 'preheader')
  }

  // ─── typing in the email ────────────────────────────────────────────────────

  let typing = $state.raw<TextEdit | null>(null)

  function type(host: HTMLElement, point?: { x: number; y: number }) {
    const owlId = host.getAttribute(OWL.id)!
    const inShell = isOwlIdInShell(current, owlId)
    const own = elementInnerHtml(inShell ? current.shell : (sectionWith(owlId)?.html ?? ''), owlId, inShell)
    if (own === null) return
    const slot = host.getAttribute(OWL.slot)
    const value = slot ? (current.slotValues[owlId] ?? current.slotValues[slot]) : undefined
    const step = `typing:${owlId}:${past.length}`
    let timer: ReturnType<typeof setTimeout> | null = null
    let kept = false
    const keep = (r: TextEditResult) => {
      kept = true
      if (slot) setSlot(owlId, r.markdown, step, false)
      else patchElement(owlId, { innerHtml: r.html }, step, false)
    }
    typing = editText(host, {
      source: slot ? editableSource(host.tagName, own, typeof value === 'string' ? value : undefined) : own,
      point,
      oninput: () => {
        ontyping?.()
        measure()
        if (timer) clearTimeout(timer)
        // The email follows while someone types, so nothing is lost if the window closes.
        timer = setTimeout(() => typing && keep(typing.read()), 500)
      },
      onlink: openLink,
      onend: (r) => {
        if (timer) clearTimeout(timer)
        typing = null
        linking = false
        if (r.changed || kept) {
          keep(r)
          void recompile().then(refreshInspector)
        } else paint()
        draw()
      },
    })
    draw()
  }
  export function finishTyping() {
    typing?.finish()
  }

  let linking = $state(false)
  let linkHref = $state('')
  function openLink() {
    if (!typing) return
    linkHref = typing.linkAtCursor()
    typing.hold(true)
    linking = true
  }
  function closeLink(apply: boolean) {
    if (!linking) return
    linking = false
    if (apply) typing?.link(linkHref.trim())
    else typing?.resume()
    typing?.hold(false)
  }

  // ─── sections ───────────────────────────────────────────────────────────────

  function freeIds(): { reserved: Set<string>; max: number } {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a local id scan, never rendered
    const reserved = new Set<string>()
    for (const html of [current.shell, ...current.sections.map((s) => s.html)])
      for (const match of html.matchAll(new RegExp(`${OWL.id}="(w\\d+)"`, 'g'))) reserved.add(match[1]!)
    return { reserved, max: Math.max(0, ...[...reserved].map((id) => Number(id.slice(1)) || 0)) }
  }

  let adding = $state<{ at: number } | null>(null)
  async function insert(section: OwlSection, at: number) {
    finishTyping()
    const sections = [...current.sections]
    sections.splice(at, 0, section)
    setDoc({ ...current, sections })
    await recompile()
    await chooseAndShow(section.id, null)
  }
  /** Under the selected section, else at the end of what the email says: a closing section with the way out stays last. */
  function placeForNew(): number {
    if (selectedIndex >= 0) return selectedIndex + 1
    const end = current.sections.length
    return end > 0 && isFooter(current.sections[end - 1]!) ? end - 1 : end
  }
  const isFooter = (section: OwlSection) => hasUnsubscribeLink(templateVariables(section.html))
  function add(starter: OwlStudioSection) {
    const at = adding?.at ?? placeForNew()
    adding = null
    const { reserved, max } = freeIds()
    void insert({ id: newSectionId(), key: starter.key, label: starter.name, html: mintOwlIdsInFragment(starter.html, max, reserved) }, at)
  }

  /** A copy has its own ids, so its texts are its own too: the values the original has go along. */
  function duplicate(id: string) {
    finishTyping()
    const section = current.sections.find((s) => s.id === id)
    if (!section) return
    const { reserved, max } = freeIds()
    const html = mintOwlIdsInFragment(section.html, max, reserved)
    const ids = (h: string) => [...h.matchAll(new RegExp(`${OWL.id}="([^"]+)"`, 'g'))].map((x) => x[1]!)
    const to = ids(html)
    const slotValues = { ...current.slotValues }
    for (const [i, id] of ids(section.html).entries()) if (current.slotValues[id] !== undefined && to[i]) slotValues[to[i]] = current.slotValues[id]
    const copy = { ...section, id: newSectionId(), label: m.email_owl_copy_of({ label: section.label }), html }
    current = { ...current, slotValues }
    void insert(copy, current.sections.indexOf(section) + 1)
  }

  function remove(section: OwlSection) {
    finishTyping()
    setDoc({ ...current, sections: current.sections.filter((s) => s.id !== section.id) })
    choose(null, null)
  }

  async function move(section: OwlSection, by: -1 | 1) {
    finishTyping()
    const from = current.sections.findIndex((s) => s.id === section.id)
    const to = from + by
    if (from < 0 || to < 0 || to >= current.sections.length) return
    const sections = [...current.sections]
    sections.splice(to, 0, ...sections.splice(from, 1))
    setDoc({ ...current, sections })
    await recompile()
    await chooseAndShow(section.id, null)
  }

  function rename(section: OwlSection, label: string) {
    if (!label.trim()) return
    setDoc({ ...current, sections: current.sections.map((s) => (s.id === section.id ? { ...s, label: label.trim() } : s)) }, `name:${section.id}`)
  }

  function setGround(ground: Ground) {
    finishTyping()
    if (!selected) return
    setDoc(updateSectionHtml(current, selected.id, withGround(selected.html, ground, brandTokens)))
    refreshInspector()
  }

  function clearSectionBackgrounds() {
    if (!container) return
    const colors = shellCanvasColorSet(current.shell, container.owlId)
    setDoc({ ...current, sections: current.sections.map((s) => ({ ...s, html: stripSectionBackgroundColors(s.html, colors) })) })
  }

  function uploaded(asset: OwlStudioAsset) {
    if (!assetList.some((a) => a.id === asset.id)) assetList = [asset, ...assetList]
  }

  // ─── keeping a section for other emails ─────────────────────────────────────

  let saving = $state<OwlSection | null>(null)
  let saveName = $state('')
  let saveDescription = $state('')
  let saveBusy = $state(false)
  let saveError = $state<string | null>(null)
  let saveNotice = $state<string | null>(null)
  const savedOf = (section: OwlSection) => savedSections.find((s) => s.key === section.key) ?? null

  function openSave(section: OwlSection) {
    finishTyping()
    const linked = savedOf(section)
    saving = current.sections.find((s) => s.id === section.id) ?? section
    saveName = linked?.name ?? section.label
    saveDescription = linked?.description ?? ''
    saveError = null
    saveNotice = null
  }
  async function runSave() {
    const section = saving
    if (!section || !saveSection) return
    if (!saveName.trim()) {
      saveError = m.email_section_name_required()
      return
    }
    saveBusy = true
    saveError = null
    const linked = savedOf(section)
    const out = await saveSection({ ...(linked ? { id: linked.key } : {}), name: saveName.trim(), description: saveDescription.trim(), html: withSlotValues(section.html, current.slotValues) })
    saveBusy = false
    if (!out.ok) {
      saveError = out.error
      return
    }
    const entry = out.section
    savedSections = savedSections.some((s) => s.key === entry.key) ? savedSections.map((s) => (s.key === entry.key ? entry : s)) : [entry, ...savedSections]
    // This email's section now comes from the saved one, so a later change can be reapplied to it.
    setDoc({ ...current, sections: current.sections.map((s) => (s.id === section.id ? { ...s, key: entry.key, label: entry.name } : s)) })
    saveNotice = linked ? m.email_section_updated({ name: entry.name }) : m.email_section_saved({ name: entry.name })
    saving = null
  }

  // ─── changing it in words ───────────────────────────────────────────────────

  let aiTarget = $state<OwlAiTarget | null>(null)
  let words = $state('')
  let aiBusy = $state(false)
  let aiStatus = $state('')
  let aiFailure = $state<string | null>(null)
  let abort: AbortController | null = null

  /** A finished AI run replaces the email; undo brings the one before back. */
  function applyAi(result: OwlAiResult) {
    setDoc(result.doc)
    if (result.subject) onsubject?.(result.subject)
    if (selectedId && !result.doc.sections.some((s) => s.id === selectedId)) choose(null, null)
    else if (selectedOwlId && !serializeOwlDoc(result.doc).includes(selectedOwlId)) choose(selectedId, null)
    refreshInspector()
  }

  async function ask(mode: 'compose' | 'edit', text: string, pictures?: string[]) {
    if (!aiEndpoint || aiBusy) return
    finishTyping()
    const endpoint = aiEndpoint
    aiBusy = true
    aiFailure = null
    aiStatus = m.email_ai_starting()
    abort = new AbortController()
    const out = await runOwlAi({
      endpoint,
      mode,
      signal: abort.signal,
      body:
        mode === 'compose'
          ? { name, subject, description: text, ...(pictures?.length ? { pictures } : {}) }
          : { doc: serializeOwlDoc(current), instruction: text, name, subject, description, ...(selectedId ? { sectionId: selectedId } : {}) },
      onstatus: (s) => (aiStatus = s),
    })
    aiBusy = false
    abort = null
    if (out.kind === 'failed') {
      aiFailure = out.message
      aiStatus = ''
      words = text
      return
    }
    if (out.kind === 'stopped') {
      aiStatus = out.message
      words = text
      return
    }
    words = ''
    applyAi({ doc: out.doc, subject: out.subject })
    aiStatus = `${mode === 'compose' ? m.email_say_done_compose() : m.email_say_done()}${out.ignored.length ? ` ${m.email_ai_left_out({ items: out.ignored.join(', ') })}` : ''}`
    if (out.sessionId) void endOwlAiSession(endpoint, out.sessionId)
  }
  function say() {
    const text = words.trim()
    if (text) void ask(current.sections.length === 0 ? 'compose' : 'edit', text)
  }
  let byHand = $state(false)

  onMount(() => {
    if (stage > 0 && stage < 480) device = 'mobile'
    void recompile()
    if (startWith) {
      words = startWith.description
      void ask('compose', startWith.description, startWith.pictures)
    }
    document.addEventListener('keydown', keys)
    return () => {
      if (compileTimer) clearTimeout(compileTimer)
      abort?.abort()
      document.removeEventListener('keydown', keys)
    }
  })

  const place = (b: Box, grow = 0) => `left:${b.x * scale - grow}px;top:${b.y * scale - grow}px;width:${b.w * scale + grow * 2}px;height:${b.h * scale + grow * 2}px`
  /** A press on a tool must not take the cursor out of the text. */
  const keepCursor = (e: Event) => e.preventDefault()
</script>

<div class="flex min-h-0 flex-1 flex-col overflow-y-auto @3xl:flex-row @3xl:overflow-hidden" data-testid="owl-studio">
  {#if canEdit}
    <aside class="hidden w-60 shrink-0 overflow-y-auto border-r border-border px-4 pt-4 pb-8 @6xl:block" aria-label={m.email_owl_sections()} inert={aiBusy}>
      <SectionLibrary {library} saved={savedSections} {look} onpick={add} />
    </aside>
  {/if}

  <!-- The email -->
  <div class="flex min-w-0 shrink-0 flex-col @3xl:flex-1 @3xl:shrink @3xl:overflow-y-auto" style:background-color={backdropColor}>
    <div class="flex w-full flex-1 flex-col items-center gap-10 px-4 pt-5 pb-6 @3xl:px-6">
      <div class="w-full max-w-[43.75rem]">{@render inbox()}</div>
      {#if compileError}
        <Text as="p" tone="destructive" role="alert">{compileError}</Text>
      {/if}
      <div class="w-full min-w-0" bind:clientWidth={stage}>
        <div
          class="relative mx-auto transition-opacity {aiBusy ? 'opacity-50' : ''} {device === 'mobile' ? 'overflow-visible rounded-2xl shadow-(--field-shadow)' : ''}"
          style:width={`${frameWidth * scale}px`}
          style:height={`${emailHeight * scale}px`}
          inert={aiBusy}
        >
          <!-- allow-same-origin only: the editor works on the rendered email; no script runs in it. -->
          <iframe
            bind:this={frame}
            title={m.email_owl_preview_title()}
            sandbox="allow-same-origin"
            srcdoc="<!doctype html><html><head></head><body></body></html>"
            onload={framed}
            class="absolute top-0 left-0 block origin-top-left border-0 {device === 'mobile' ? 'rounded-2xl' : ''}"
            style:width={`${frameWidth}px`}
            style:height={`${emailHeight}px`}
            style:transform={scale < 1 ? `scale(${scale})` : undefined}
            data-testid="owl-preview"
          ></iframe>
          {#if canEdit && !aiBusy}
            <div class="pointer-events-none absolute inset-0">
              {#if hoverBox}<div class="absolute rounded-md ring-1 ring-foreground/25" style={place(hoverBox, 3)}></div>{/if}
              {#if partBox}<div class="absolute rounded-md ring-1 ring-foreground/50" style={place(partBox, 3)} data-testid="owl-selected-part"></div>{/if}
              {#if sectionBox && selected}
                {@const section = selected}
                <div bind:this={mark} class="absolute scroll-mt-16 scroll-mb-28 rounded-lg ring-2 ring-foreground" style={place(sectionBox)} data-testid="owl-selected-section"></div>
                <div
                  class="glass pointer-events-auto absolute flex items-center gap-0.5 rounded-xl p-1 shadow-lg"
                  style={`right:${Math.max(0, frameWidth * scale - (sectionBox.x + sectionBox.w) * scale + 8)}px;top:${sectionBox.y * scale - 38}px`}
                  role="toolbar"
                  tabindex="-1"
                  aria-label={section.label}
                  onpointerdown={keepCursor}
                  onmousedown={keepCursor}
                  data-testid="owl-section-tools"
                >
                  <Button variant="ghost" size="icon-xs" aria-label={m.email_owl_move_up()} title={m.email_owl_move_up()} disabled={selectedIndex === 0} onclick={() => void move(section, -1)}><ArrowUp /></Button>
                  <Button variant="ghost" size="icon-xs" aria-label={m.email_owl_move_down()} title={m.email_owl_move_down()} disabled={selectedIndex === current.sections.length - 1} onclick={() => void move(section, 1)}><ArrowDown /></Button>
                  <Button variant="ghost" size="icon-xs" aria-label={m.email_owl_duplicate()} title={m.email_owl_duplicate()} onclick={() => duplicate(section.id)}><Copy /></Button>
                  <Button variant="ghost" size="icon-xs" aria-label={m.email_text_bold()} title={m.email_text_bold()} disabled={!typing} onclick={() => typing?.bold()}><Bold /></Button>
                  <Popover.Root
                    open={linking}
                    onOpenChange={(open) => {
                      if (!open) closeLink(false)
                    }}
                  >
                    <Popover.Trigger>
                      {#snippet child({ props })}
                        <Button {...props} variant="ghost" size="icon-xs" aria-label={m.email_text_link()} title={m.email_text_link()} disabled={!typing} onclick={openLink}><LinkIcon /></Button>
                      {/snippet}
                    </Popover.Trigger>
                    <Popover.Content side="top" onCloseAutoFocus={keepCursor}>
                      <form
                        class="flex items-center gap-2"
                        onsubmit={(e) => {
                          e.preventDefault()
                          closeLink(true)
                        }}
                      >
                        <Input bind:value={linkHref} inputmode="url" placeholder="https://" aria-label={m.email_text_link_address()} dictation={false} class="flex-1" data-testid="owl-link-address" />
                        <Button type="submit">{m.email_text_link_set()}</Button>
                      </form>
                    </Popover.Content>
                  </Popover.Root>
                  {#if aiEndpoint}
                    <Button variant="ghost" size="icon-xs" aria-label={m.email_ai_open_section()} title={m.email_ai_open_section()} onclick={() => (finishTyping(), (aiTarget = { kind: 'section', sectionId: section.id, label: section.label }))} data-testid="owl-ai-section"><Sparkles /></Button>
                  {/if}
                  <Button variant="ghost" size="icon-xs" aria-label={m.email_owl_remove()} title={m.email_owl_remove()} onclick={() => remove(section)} data-testid="owl-remove"><Trash2 /></Button>
                </div>
                <div class="pointer-events-auto absolute flex -translate-1/2 items-center" style={`left:${(sectionBox.x + sectionBox.w / 2) * scale}px;top:${(sectionBox.y + sectionBox.h) * scale}px`}>
                  <Button size="icon-xs" aria-label={m.email_add_section_here()} title={m.email_add_section_here()} onclick={() => (adding = { at: selectedIndex + 1 })} data-testid="owl-add-here"><Plus /></Button>
                </div>
              {/if}
            </div>
          {/if}
        </div>
      </div>
      {#if canEdit}
        {#if current.sections.length === 0}
          <Empty.Root class="flex-none">
            <Empty.Header>
              <Empty.Title>{m.email_empty_title()}</Empty.Title>
              <Empty.Description>{m.email_empty_text()}</Empty.Description>
            </Empty.Header>
            <Button onclick={() => (adding = { at: 0 })} data-testid="owl-add">{m.email_add_section()}</Button>
          </Empty.Root>
        {:else}
          <Button variant="outline" class="@6xl:hidden" onclick={() => (adding = { at: placeForNew() })} data-testid="owl-add"><Plus />{m.email_add_section()}</Button>
        {/if}
      {/if}
      {#if canEdit && aiEndpoint}
        <form
          class="glass sticky bottom-4 z-10 mt-auto flex w-full max-w-xl flex-col gap-1 rounded-2xl p-2 shadow-xl"
          onsubmit={(e) => {
            e.preventDefault()
            say()
          }}
          data-testid="owl-say"
        >
          {#if aiFailure}<Text as="p" size="small" tone="destructive" role="alert" class="px-2 pt-1">{aiFailure}</Text>
          {:else if aiStatus}<Text as="p" size="small" tone="muted" role="status" class="px-2 pt-1">{aiStatus}</Text>{/if}
          <div class="flex items-center gap-2">
            <Button variant="ghost" size="icon" aria-label={m.email_ai_open_email()} title={m.email_ai_open_email()} disabled={aiBusy} onclick={() => (finishTyping(), (aiTarget = { kind: 'email' }))} data-testid="owl-ai"><Sparkles /></Button>
            <Input
              bind:value={words}
              disabled={aiBusy}
              containerClass="flex-1"
              aria-label={m.email_say_label()}
              placeholder={current.sections.length === 0 ? m.email_say_compose() : selected ? m.email_say_section({ label: selected.label }) : m.email_say_email()}
              data-testid="owl-say-input"
            />
            {#if aiBusy}
              <Button variant="outline" size="icon" aria-label={m.email_ai_stop()} title={m.email_ai_stop()} onclick={() => abort?.abort()} data-testid="owl-say-stop"><Square /></Button>
            {:else}
              <Button type="submit" size="icon" aria-label={m.email_say_go()} title={m.email_say_go()} disabled={!words.trim()} data-testid="owl-say-go"><ArrowUp /></Button>
            {/if}
          </div>
        </form>
      {/if}
    </div>
  </div>

  <!-- What is selected -->
  <aside class="w-full shrink-0 border-t border-border px-4 pt-5 pb-8 @3xl:w-72 @3xl:overflow-y-auto @3xl:border-t-0 @3xl:border-l" aria-label={m.email_owl_details()} inert={aiBusy}>
    {#if canEdit && (selected || shellSelected)}
      <div class="flex flex-col gap-6">
        {#key `${selectedId}:${selectedOwlId}`}
          <SectionPanel
            label={selected?.label ?? (selectedOwlId === container?.owlId ? m.email_owl_container() : selectedOwlId === backdrop?.owlId ? m.email_owl_backdrop() : m.email_panel_frame())}
            html={selected?.html ?? current.shell}
            values={current.slotValues}
            {grounds}
            {brandTokens}
            assets={assetList}
            focusId={selectedOwlId}
            onground={selected ? setGround : null}
            onpicture={(owlId, slot, src) => (slot ? setSlot(owlId, src) : setAttribute(owlId, 'src', src))}
            onalt={(owlId, alt) => setAttribute(owlId, 'alt', alt)}
            onlink={(owlId, slot, href) => (slot ? setSlot(owlId, href) : setAttribute(owlId, 'href', href))}
            onblock={(owlId, on) => setSlot(owlId, on ? null : false)}
            onuploaded={uploaded}
            saveLabel={selected && savedOf(selected) ? m.email_section_update_button() : m.email_panel_save()}
            onsave={selected && saveSection ? () => selected && openSave(selected) : undefined}
          />
        {/key}
        {#if saveNotice}<Text as="p" size="small" tone="muted" role="status" data-testid="owl-section-saved">{saveNotice}</Text>{/if}
        <details class="border-t border-border pt-4" bind:open={byHand} data-testid="owl-by-hand">
          <summary class="type-label cursor-pointer">{m.email_panel_by_hand()}</summary>
          <div class="mt-4 flex flex-col gap-5">
            {#if selected}
              {@const section = selected}
              <label class="flex flex-col gap-1.5">
                <Heading level={3} as="span">{m.email_owl_section_name()}</Heading>
                <Input value={section.label} dictation={false} onchange={(e) => rename(section, e.currentTarget.value)} data-testid="owl-section-name" />
              </label>
            {/if}
            {#if byHand}
              {#key `${selectedId}:${selectedOwlId}`}
                <ElementInspector
                  bind:this={inspector}
                  read={() => read(selectedOwlId)}
                  {slots}
                  doc={current}
                  {brandTokens}
                  assets={assetList}
                  canUpload
                  part={selectedOwlId !== null && selectedOwlId === container?.owlId ? 'container' : selectedOwlId !== null && selectedOwlId === backdrop?.owlId ? 'backdrop' : null}
                  onpatch={patchByHand}
                  onslot={(owlId, value) => setSlot(owlId, value)}
                  onselect={(owlId) => void chooseAndShow(isOwlIdInShell(current, owlId) ? null : selectedId, owlId)}
                  onhover={(owlId) => {
                    pointedAt = owlId
                    draw()
                  }}
                  onuploaded={uploaded}
                  onclearbackgrounds={clearSectionBackgrounds}
                  onai={aiEndpoint ? (owlId, tag) => (aiTarget = { kind: 'element', owlId, label: `<${tag}>` }) : undefined}
                />
              {/key}
            {/if}
          </div>
        </details>
      </div>
    {:else}
      {@render email()}
    {/if}
  </aside>
</div>

{#if adding}
  <Dialog.Root
    open={true}
    onOpenChange={(open) => {
      if (!open) adding = null
    }}
  >
    <Dialog.Content class="max-h-[85dvh] max-w-3xl grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)]" data-testid="owl-add-dialog">
      <Dialog.Header><Dialog.Title>{m.email_add_section()}</Dialog.Title></Dialog.Header>
      <div class="@container -mx-1 overflow-y-auto px-1 pb-2">
        <SectionLibrary {library} saved={savedSections} {look} columns onpick={add} />
      </div>
    </Dialog.Content>
  </Dialog.Root>
{/if}

{#if aiTarget && aiEndpoint}
  {#key aiTarget}
    <OwlAiDialog target={aiTarget} endpoint={aiEndpoint} {name} {subject} {description} getDoc={() => current} onapply={applyAi} onclose={() => (aiTarget = null)} />
  {/key}
{/if}

{#if saving}
  <Dialog.Root
    open={true}
    onOpenChange={(open) => {
      if (!open && !saveBusy) saving = null
    }}
  >
    <Dialog.Content class="max-w-md grid-cols-[minmax(0,1fr)]" data-testid="owl-save-section-dialog">
      <Dialog.Header>
        <Dialog.Title>{saving && savedOf(saving) ? m.email_section_update_title() : m.email_section_save_title()}</Dialog.Title>
        <Dialog.Description>{m.email_section_save_intro()}</Dialog.Description>
      </Dialog.Header>
      <label class="flex flex-col gap-1.5">
        <Text size="small" tone="muted">{m.coworkers_field_name()}</Text>
        <Input bind:value={saveName} disabled={saveBusy} data-testid="owl-save-section-name" />
      </label>
      <label class="flex flex-col gap-1.5">
        <Text size="small" tone="muted">{m.email_section_description()}</Text>
        <Textarea rows={2} bind:value={saveDescription} disabled={saveBusy} placeholder={m.email_section_description_placeholder()} />
      </label>
      {#if saveError}<Text as="p" tone="destructive" role="alert">{saveError}</Text>{/if}
      <Dialog.Footer>
        <Button variant="outline" disabled={saveBusy} onclick={() => (saving = null)}>{m.email_ai_close()}</Button>
        <Button disabled={saveBusy || !saveName.trim()} onclick={() => void runSave()} data-testid="owl-save-section-confirm">{m.email_section_save_confirm()}</Button>
      </Dialog.Footer>
    </Dialog.Content>
  </Dialog.Root>
{/if}
