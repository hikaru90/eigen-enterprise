<script lang="ts" module>
  import type { OwlIssue, OwlSlot } from '../../../core-modules/email/platform/templates/owl/format'

  /** What a compile of the current doc gives the builder (the preview API's owl answer). */
  export type OwlStudioPreview = {
    html: string
    issues: OwlIssue[]
    sectionSlots: Record<string, OwlSlot[]>
    sectionHtml: Record<string, string>
  }

  /** A library section the builder can add (brand-stamped on the server). */
  export type OwlStudioSection = { key: string; name: string; description: string; html: string }
</script>

<script lang="ts">
  import * as Item from '$lib/components/ui/item'
  import { Heading } from '$lib/components/ui/typography'
  import AlertTriangle from '@lucide/svelte/icons/alert-triangle'
  import ChevronDown from '@lucide/svelte/icons/chevron-down'
  import ChevronUp from '@lucide/svelte/icons/chevron-up'
  import Copy from '@lucide/svelte/icons/copy'
  import Layers from '@lucide/svelte/icons/layers'
  import Monitor from '@lucide/svelte/icons/monitor'
  import BookmarkPlus from '@lucide/svelte/icons/bookmark-plus'
  import Pencil from '@lucide/svelte/icons/pencil'
  import Sparkles from '@lucide/svelte/icons/sparkles'
  import Plus from '@lucide/svelte/icons/plus'
  import Smartphone from '@lucide/svelte/icons/smartphone'
  import Trash2 from '@lucide/svelte/icons/trash-2'
  import XCircle from '@lucide/svelte/icons/x-circle'
  import { onMount, tick, untrack } from 'svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { Textarea } from '$lib/components/ui/textarea'
  import { m } from '$lib/paraglide/messages.js'
  import {
    brandColorOptions,
    orderColorOptions,
    type BrandColorOption,
  } from '../../../core-modules/email/platform/templates/owl/colors'
  import { OWL } from '../../../core-modules/email/platform/templates/owl/format'
  import {
    findPreviewElByOwlId,
    syncInlinePreviewOutlines,
  } from '../../../core-modules/email/platform/templates/owl/preview-outline'
  import { newSectionId, type OwlDoc, type OwlSection } from '../../../core-modules/email/platform/templates/owl/studio'
  import {
    applyInspectorPatch,
    applyShellInspectorPatch,
    enumOptions,
    extractInspector,
    extractShellInspector,
    findSectionIdForOwlId,
    isColorStyleProp,
    isOwlIdInShell,
    mintOwlDoc,
    mintOwlIdsInFragment,
    nextStylePropertyToAdd,
    shellBackdropBackgroundColor,
    shellBackdropCrumb,
    shellCanvasBackgroundColor,
    shellCanvasColorSet,
    shellCanvasCrumb,
    stripSectionBackgroundColors,
    stylePropertyOptions,
    styleRowKind,
    suggestedAttributes,
    updateSectionHtml,
    updateShellHtml,
    type AttrRow,
    type InspectorPatch,
    type InspectorSnapshot,
    type StyleRow,
  } from '../../../core-modules/email/platform/templates/owl/studio-client'
  import { tokenRefs } from '../../../core-modules/email/platform/templates/owl/token-refs'
  import * as Dialog from '$lib/components/ui/dialog'
  import AssetPicker, { type OwlStudioAsset } from './asset-picker.svelte'
  import OwlAiDialog, { type OwlAiResult, type OwlAiTarget } from './owl-ai-dialog.svelte'
  import StyleColorCombobox from './style-color-combobox.svelte'
  import StylePropertyCombobox from './style-property-combobox.svelte'

  /**
   * Owlery's OwlStudio (the visual email builder), on eigenEnterprise's UI kit: the section
   * list (add from the library, reorder, rename, duplicate, remove; the email backdrop and
   * container), the live preview (desktop / mobile, click an element to select it, outlines
   * on hover and selection, compiler issues), and the inspector (content, inline styles,
   * attributes, HTML source) with the selected section's content slots. Every change goes
   * through `setDoc`, which reports the doc to the page and schedules a recompile — no
   * `$effect`. The page owns saving, the subject, the test values and the compile itself
   * (`compile`, the preview API). Ported in full (2026-12-10): the company's saved sections in the
   * library and "Save as section", image slots and <img> elements picked from the asset library or
   * uploaded (drop or choose), and the AI (build from a description, write copy, edit the email, a
   * section or an element by instruction, streamed) — every result lands in the unsaved doc.
   */
  let {
    doc: initialDoc,
    library,
    saved: initialSaved = [],
    assets: initialAssets = [],
    brandTokens,
    canEdit = false,
    aiEndpoint = null,
    name = '',
    subject = '',
    description = '',
    compile,
    onchange,
    onsubject,
    saveSection,
  }: {
    doc: OwlDoc
    library: OwlStudioSection[]
    /** The company's saved sections (key = the saved section's id), in the email design. */
    saved?: OwlStudioSection[]
    /** The asset library's images and logos. */
    assets?: OwlStudioAsset[]
    brandTokens: Record<string, string>
    /** The owner or an admin: may upload, save sections and use the AI. */
    canEdit?: boolean
    /** The email's AI routes (…/emails/<id>/ai); null hides the AI. */
    aiEndpoint?: string | null
    name?: string
    subject?: string
    /** What the email is for (the AI's default brief). */
    description?: string
    /** Renders the doc (the preview API); the page shows a failure with its report. */
    compile: (doc: OwlDoc) => Promise<{ ok: true; preview: OwlStudioPreview } | { ok: false; error: string }>
    onchange: (doc: OwlDoc) => void
    /** The AI suggested a subject (compose). */
    onsubject?: (subject: string) => void
    /** Saves a section to the library (email.section_save); with `id`, updates that saved section. */
    saveSection?: (input: { id?: string; name: string; description: string; html: string }) => Promise<{ ok: true; section: OwlStudioSection } | { ok: false; error: string }>
  } = $props()

  let currentDoc = $state<OwlDoc>(untrack(() => JSON.parse(JSON.stringify(initialDoc)) as OwlDoc))
  let savedSections = $state<OwlStudioSection[]>(untrack(() => [...initialSaved]))
  let assetList = $state<OwlStudioAsset[]>(untrack(() => [...initialAssets]))
  let aiTarget = $state<OwlAiTarget | null>(null)
  let saveTarget = $state<OwlSection | null>(null)
  let saveName = $state('')
  let saveDescription = $state('')
  let saveBusy = $state(false)
  let saveError = $state<string | null>(null)
  let saveNotice = $state<string | null>(null)
  let selectedId = $state<string | null>(untrack(() => initialDoc.sections[0]?.id ?? null))
  let selectedOwlId = $state<string | null>(null)
  let renamingSectionId = $state<string | null>(null)
  let renameDraft = $state('')
  let renameInputEl = $state<HTMLInputElement | null>(null)
  let device = $state<'desktop' | 'mobile'>('desktop')
  let preview = $state<OwlStudioPreview | null>(null)
  let compileError = $state<string | null>(null)
  let addOpen = $state(false)
  let issuesOpen = $state(false)
  let inspector = $state<InspectorSnapshot | null>(null)
  let styleRows = $state<StyleRow[]>([])
  let attrRows = $state<AttrRow[]>([])
  let textDraft = $state('')
  let rawHtmlDraft = $state('')
  let editOwlId = $state<string | null>(null)
  let previewRoot = $state<HTMLElement | null>(null)
  let previewIframe = $state<HTMLIFrameElement | null>(null)
  let previewScrollEl = $state<HTMLDivElement | null>(null)
  let breadcrumbHoverOwlId = $state<string | null>(null)
  let hoverMarkedEl: HTMLElement | null = null
  /** The live node of the last preview click — preferred over an id lookup for the outline. */
  let selectedMarkedEl: HTMLElement | null = null

  const colorOptions = $derived(brandColorOptions(brandTokens))
  const cssPropertyOptions = stylePropertyOptions()
  const emailContainer = $derived(shellCanvasCrumb(currentDoc.shell))
  const emailContainerColor = $derived(shellCanvasBackgroundColor(currentDoc.shell) ?? '')
  const emailBackdrop = $derived(shellBackdropCrumb(currentDoc.shell))
  const emailBackdropColor = $derived(shellBackdropBackgroundColor(currentDoc.shell) ?? '')
  const selectedIsEmailContainer = $derived(emailContainer !== null && selectedOwlId === emailContainer.owlId)
  const selectedIsEmailBackdrop = $derived(emailBackdrop !== null && selectedOwlId === emailBackdrop.owlId)
  const selectedIsShell = $derived(selectedOwlId !== null && isOwlIdInShell(currentDoc, selectedOwlId))
  const selectedSection = $derived(currentDoc.sections.find((s) => s.id === selectedId) ?? null)
  const selectedSlots = $derived(selectedId ? (preview?.sectionSlots[selectedId] ?? []) : [])
  const errorCount = $derived(preview?.issues.filter((i) => i.severity === 'error').length ?? 0)
  const warningCount = $derived(preview?.issues.filter((i) => i.severity === 'warning').length ?? 0)
  /** The brand tokens the inspected element follows (data-owl-token), as "property: token". */
  const inspectorTokens = $derived(
    inspector ? tokenRefs(inspector.tokenRef).map(([p, n]) => `${p}: ${n}`) : [],
  )

  // ─── the doc ────────────────────────────────────────────────────────────────

  /** The one way the doc changes: the page hears of it and the preview recompiles. */
  function setDoc(next: OwlDoc) {
    currentDoc = next
    onchange(next)
    scheduleRecompile()
  }

  let compileTimer: ReturnType<typeof setTimeout> | null = null
  let compileSeq = 0

  function scheduleRecompile() {
    if (compileTimer) clearTimeout(compileTimer)
    compileTimer = setTimeout(() => void recompile(), 250)
  }

  /** Re-renders the preview now (the page calls it when the subject or test values change). */
  export async function recompile() {
    const minted = mintOwlDoc(currentDoc)
    if (JSON.stringify(minted) !== JSON.stringify(currentDoc)) {
      currentDoc = minted
      onchange(minted)
    }
    const mine = ++compileSeq
    const out = await compile(minted)
    // Only the newest compile may paint the preview (a slow earlier one must not overwrite it).
    if (mine !== compileSeq) return
    if (!out.ok) {
      compileError = out.error
      return
    }
    compileError = null
    if (preview?.html !== out.preview.html) {
      hoverMarkedEl = null
      selectedMarkedEl = null
    }
    preview = out.preview
  }

  onMount(() => {
    // Ids are minted in the browser (DOMParser): every element needs one to be selectable.
    void recompile()

    // Hover outlines clear when the pointer leaves the preview or the window loses focus.
    function clearHover() {
      if (!hoverMarkedEl) return
      hoverMarkedEl = null
      syncPreviewOutlines()
    }
    function onDocumentPointerMove(e: PointerEvent) {
      const scroll = previewScrollEl
      if (scroll?.contains(e.target as Node)) return
      if (markedElementAtPoint(e.clientX, e.clientY) !== null) return
      clearHover()
    }
    function onDocumentPointerDown(e: PointerEvent) {
      if (previewScrollEl?.contains(e.target as Node)) return
      clearHover()
    }
    document.addEventListener('pointermove', onDocumentPointerMove, { passive: true })
    document.addEventListener('pointerdown', onDocumentPointerDown, { passive: true })
    window.addEventListener('blur', clearHover)
    return () => {
      if (compileTimer) clearTimeout(compileTimer)
      document.removeEventListener('pointermove', onDocumentPointerMove)
      document.removeEventListener('pointerdown', onDocumentPointerDown)
      window.removeEventListener('blur', clearHover)
    }
  })

  // ─── preview selection and outlines ─────────────────────────────────────────

  function sectionRootInPreview(sectionId: string): Element | null {
    if (!previewRoot) return null
    const idx = currentDoc.sections.findIndex((s) => s.id === sectionId)
    if (idx < 0) return null
    return previewRoot.querySelectorAll(`[${OWL.role}="section"]`)[idx] ?? null
  }

  /** Prefers the selected section when an id appears in more than one fragment. */
  function sectionIdForOwlId(owlId: string): string | null {
    if (selectedId && currentDoc.sections.some((s) => s.id === selectedId && s.html.includes(`${OWL.id}="${owlId}"`))) {
      return selectedId
    }
    return findSectionIdForOwlId(currentDoc, owlId)
  }

  function editHtmlForOwlId(owlId: string): string | null {
    if (isOwlIdInShell(currentDoc, owlId)) return currentDoc.shell
    const sectionId = sectionIdForOwlId(owlId)
    return sectionId ? (currentDoc.sections.find((s) => s.id === sectionId)?.html ?? null) : null
  }

  function extractForOwlId(owlId: string): InspectorSnapshot | null {
    if (isOwlIdInShell(currentDoc, owlId)) return extractShellInspector(currentDoc.shell, owlId)
    const html = editHtmlForOwlId(owlId)
    return html === null ? null : extractInspector(html, owlId)
  }

  function previewElForOwlId(owlId: string): HTMLElement | null {
    if (!previewRoot) return null
    if (isOwlIdInShell(currentDoc, owlId)) return findPreviewElByOwlId(previewRoot, null, owlId)
    const sectionId = sectionIdForOwlId(owlId)
    return findPreviewElByOwlId(previewRoot, sectionId ? sectionRootInPreview(sectionId) : null, owlId)
  }

  function markedElementAtPoint(x: number, y: number): HTMLElement | null {
    const iframe = previewIframe
    const root = previewRoot
    if (!iframe || !root) return null
    const rect = iframe.getBoundingClientRect()
    if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return null
    const hit = root.ownerDocument.elementFromPoint(x - rect.left, y - rect.top)
    const marked = hit?.closest(`[${OWL.id}]`) as HTMLElement | null
    return marked && root.contains(marked) ? marked : null
  }

  function syncPreviewOutlines() {
    if (!previewRoot) return
    if (hoverMarkedEl && !previewRoot.contains(hoverMarkedEl)) hoverMarkedEl = null
    if (selectedMarkedEl && !previewRoot.contains(selectedMarkedEl)) selectedMarkedEl = null
    const crumbEl = breadcrumbHoverOwlId ? previewElForOwlId(breadcrumbHoverOwlId) : null
    const selectedEl = selectedMarkedEl ?? (selectedOwlId ? previewElForOwlId(selectedOwlId) : null)
    syncInlinePreviewOutlines(previewRoot, { hoverEl: crumbEl ?? hoverMarkedEl, selectedEl })
  }

  /** The iframe (re)loaded a new render: wire its events and repaint the outlines. */
  function handlePreviewLoad() {
    const frameDoc = previewIframe?.contentDocument
    if (!frameDoc?.body) return
    previewRoot = frameDoc.body
    frameDoc.addEventListener('mouseover', handleFrameMouseOver, { passive: true })
    frameDoc.addEventListener('click', handlePreviewClick)
    syncPreviewOutlines()
  }

  function handleFrameMouseOver(e: MouseEvent) {
    const root = previewRoot
    const target = e.target as Element | null
    if (!root || !target || typeof target.closest !== 'function' || !root.contains(target)) return
    const marked = target.closest(`[${OWL.id}]`) as HTMLElement | null
    if (!marked || !root.contains(marked) || hoverMarkedEl === marked) return
    hoverMarkedEl = marked
    syncPreviewOutlines()
  }

  function handlePreviewClick(e: MouseEvent) {
    const root = previewRoot
    const target = e.target as Element | null
    if (!root || !target || typeof target.closest !== 'function' || !root.contains(target)) return
    const marked = target.closest(`[${OWL.id}]`) as HTMLElement | null
    if (!marked || !root.contains(marked)) return
    // A click selects; links in the preview never navigate.
    e.preventDefault()
    e.stopPropagation()
    const owlId = marked.getAttribute(OWL.id)!
    let sectionId: string | null = null
    if (!isOwlIdInShell(currentDoc, owlId)) {
      const sectionRoot = marked.closest(`[${OWL.role}="section"]`)
      if (sectionRoot && root.contains(sectionRoot)) {
        const idx = [...root.querySelectorAll(`[${OWL.role}="section"]`)].indexOf(sectionRoot)
        if (idx >= 0) sectionId = currentDoc.sections[idx]?.id ?? null
      }
    }
    selectOwlId(owlId, sectionId, marked)
  }

  function afterSelection() {
    refreshInspector()
    void tick().then(() => {
      hoverMarkedEl = null
      breadcrumbHoverOwlId = null
      syncPreviewOutlines()
      if (selectedOwlId) previewElForOwlId(selectedOwlId)?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
    })
  }

  function selectOwlId(owlId: string, sectionId?: string | null, el?: HTMLElement | null) {
    selectedOwlId = owlId
    selectedMarkedEl = el ?? null
    if (isOwlIdInShell(currentDoc, owlId)) selectedId = null
    else selectedId = sectionId ?? findSectionIdForOwlId(currentDoc, owlId) ?? selectedId
    afterSelection()
  }

  function selectShellPart(owlId: string | undefined) {
    if (!owlId) return
    selectedOwlId = owlId
    selectedMarkedEl = null
    selectedId = null
    afterSelection()
  }

  function selectSection(section: OwlSection) {
    selectedId = section.id
    selectedOwlId = null
    selectedMarkedEl = null
    afterSelection()
  }

  function clearSelection() {
    selectedOwlId = null
    selectedMarkedEl = null
    breadcrumbHoverOwlId = null
    refreshInspector()
    syncPreviewOutlines()
  }

  function setBreadcrumbHover(owlId: string | null) {
    breadcrumbHoverOwlId = owlId
    syncPreviewOutlines()
  }

  function handleIssueClick(issue: OwlIssue) {
    if (issue.owlId) selectOwlId(issue.owlId)
  }

  // ─── the inspector ──────────────────────────────────────────────────────────

  function slotTextOf(snap: InspectorSnapshot): string {
    const value = currentDoc.slotValues[snap.owlId] ?? (snap.slotName ? currentDoc.slotValues[snap.slotName] : undefined)
    return typeof value === 'string' ? value : snap.textContent
  }

  function isTextSlot(snap: InspectorSnapshot | null): boolean {
    return Boolean(snap?.slotName) && (!snap?.slotType || snap.slotType === 'text')
  }

  /** Reads the selected element back into the inspector fields (after a selection or an edit). */
  function refreshInspector() {
    const snap = selectedOwlId ? extractForOwlId(selectedOwlId) : null
    inspector = snap
    if (!snap || !selectedOwlId || editHtmlForOwlId(selectedOwlId) === null) {
      editOwlId = null
      textDraft = ''
      return
    }
    editOwlId = selectedOwlId
    styleRows = snap.styleRows.map((r) => ({ ...r }))
    attrRows = snap.attrRows.map((r) => ({ ...r }))
    textDraft = isTextSlot(snap) ? slotTextOf(snap) : snap.textContent
    rawHtmlDraft = snap.rawHtml
  }

  function applyToOwlId(owlId: string, patch: InspectorPatch) {
    if (isOwlIdInShell(currentDoc, owlId)) {
      // A container background edit cascades: section fills matching the OLD container
      // surface are removed so the new colour shows through everywhere.
      const wasContainer = emailContainer !== null && emailContainer.owlId === owlId
      const oldColors =
        wasContainer && patch.styleRows?.some((r) => r.prop.trim().toLowerCase() === 'background-color')
          ? shellCanvasColorSet(currentDoc.shell, owlId)
          : null
      const nextShell = applyShellInspectorPatch(currentDoc.shell, owlId, patch)
      if (nextShell === null) return
      let next = updateShellHtml(currentDoc, nextShell)
      if (oldColors) {
        next = { ...next, sections: next.sections.map((s) => ({ ...s, html: stripSectionBackgroundColors(s.html, oldColors) })) }
      }
      setDoc(next)
      refreshInspector()
      return
    }
    const sectionId = sectionIdForOwlId(owlId)
    const section = sectionId ? currentDoc.sections.find((s) => s.id === sectionId) : null
    if (!section) return
    const nextHtml = applyInspectorPatch(section.html, owlId, patch)
    if (nextHtml === null) return
    setDoc(updateSectionHtml(currentDoc, section.id, nextHtml))
    refreshInspector()
  }

  function applyStyleRows() {
    if (editOwlId) applyToOwlId(editOwlId, { styleRows })
  }

  function applyAttrRows() {
    if (editOwlId) applyToOwlId(editOwlId, { attrRows })
  }

  function applyTextDraft() {
    if (!editOwlId) return
    if (inspector && isTextSlot(inspector)) {
      setSlot(inspector.owlId, textDraft)
      return
    }
    applyToOwlId(editOwlId, { textContent: textDraft })
  }

  function applyRawHtml() {
    if (selectedOwlId) applyToOwlId(selectedOwlId, { rawHtml: rawHtmlDraft })
  }

  /** The brand value a new colour style starts from. */
  function prefillStyleValue(prop: string): string {
    const p = prop.trim().toLowerCase()
    if (p === 'color') return brandTokens.foreground ?? ''
    if (p === 'background-color') return brandTokens.surface ?? ''
    if (p === 'border-color' || p === 'outline-color') return brandTokens.border ?? ''
    return ''
  }

  function colorOptionsForProp(prop: string): BrandColorOption[] {
    return orderColorOptions(colorOptions, prefillStyleValue(prop))
  }

  function handleStylePropChange(row: StyleRow) {
    if (isColorStyleProp(row.prop)) row.value = prefillStyleValue(row.prop)
    applyStyleRows()
  }

  function addStyleRow() {
    const prop = nextStylePropertyToAdd(styleRows)
    styleRows = [...styleRows, { prop, value: prefillStyleValue(prop) }]
  }

  function removeStyleRow(index: number) {
    styleRows = styleRows.filter((_, j) => j !== index)
    applyStyleRows()
  }

  function addAttrRow() {
    const suggested = suggestedAttributes(inspector?.tag ?? 'td').find((a) => !attrRows.some((r) => r.name === a))
    attrRows = [...attrRows, { name: suggested ?? '', value: '' }]
  }

  function removeAttrRow(index: number) {
    attrRows = attrRows.filter((_, j) => j !== index)
    applyAttrRows()
  }

  /**
   * Removes baked-in section backgrounds (white, the container colour or its pin colour) so
   * sections take the container background again; authored surfaces like buttons stay.
   */
  function clearSectionBackgrounds() {
    if (!emailContainer) return
    const colors = shellCanvasColorSet(currentDoc.shell, emailContainer.owlId)
    setDoc({ ...currentDoc, sections: currentDoc.sections.map((s) => ({ ...s, html: stripSectionBackgroundColors(s.html, colors) })) })
    refreshInspector()
  }

  // ─── slots ──────────────────────────────────────────────────────────────────

  function slotValue(slot: OwlSlot): string | boolean | undefined {
    return currentDoc.slotValues[slot.owlId] ?? currentDoc.slotValues[slot.name]
  }

  /** Sets (or, with null, clears) a slot value — per element id, so two copies of a section stay independent. */
  function setSlot(key: string, value: string | boolean | null) {
    const values = { ...currentDoc.slotValues }
    if (value === null) delete values[key]
    else values[key] = value
    setDoc({ ...currentDoc, slotValues: values })
  }

  function setPreheader(value: string) {
    setDoc({ ...currentDoc, preheader: value })
  }

  // ─── sections ───────────────────────────────────────────────────────────────

  function nextFreeIds(): { reserved: Set<string>; max: number } {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a local id scan, never rendered
    const reserved = new Set<string>()
    for (const html of [currentDoc.shell, ...currentDoc.sections.map((s) => s.html)]) {
      for (const match of html.matchAll(new RegExp(`${OWL.id}="(w\\d+)"`, 'g'))) reserved.add(match[1]!)
    }
    let max = 0
    for (const id of reserved) max = Math.max(max, Number(id.slice(1)) || 0)
    return { reserved, max }
  }

  function addSection(starter: OwlStudioSection) {
    const { reserved, max } = nextFreeIds()
    const section = { id: newSectionId(), key: starter.key, label: starter.name, html: mintOwlIdsInFragment(starter.html, max, reserved) }
    setDoc({ ...currentDoc, sections: [...currentDoc.sections, section] })
    addOpen = false
    selectSection(section)
  }

  function duplicateSection(section: OwlSection) {
    const idx = currentDoc.sections.findIndex((s) => s.id === section.id)
    const { reserved, max } = nextFreeIds()
    const copy = {
      ...section,
      id: newSectionId(),
      label: m.email_owl_copy_of({ label: section.label }),
      html: mintOwlIdsInFragment(section.html, max, reserved),
    }
    const sections = [...currentDoc.sections]
    sections.splice(idx + 1, 0, copy)
    setDoc({ ...currentDoc, sections })
    selectSection(copy)
  }

  function removeSection(id: string) {
    const idx = currentDoc.sections.findIndex((s) => s.id === id)
    const sections = currentDoc.sections.filter((s) => s.id !== id)
    if (renamingSectionId === id) cancelRename()
    setDoc({ ...currentDoc, sections })
    if (selectedId === id) {
      selectedId = sections.length > 0 ? sections[Math.max(0, idx - 1)]!.id : null
      selectedOwlId = null
      selectedMarkedEl = null
      refreshInspector()
    }
  }

  function moveSection(id: string, dir: -1 | 1) {
    const idx = currentDoc.sections.findIndex((s) => s.id === id)
    const to = idx + dir
    if (idx < 0 || to < 0 || to >= currentDoc.sections.length) return
    const sections = [...currentDoc.sections]
    const [moved] = sections.splice(idx, 1)
    sections.splice(to, 0, moved!)
    setDoc({ ...currentDoc, sections })
  }

  function startRename(section: OwlSection) {
    renamingSectionId = section.id
    renameDraft = section.label
    selectSection(section)
    void tick().then(() => {
      renameInputEl?.focus()
      renameInputEl?.select()
    })
  }

  function cancelRename() {
    renamingSectionId = null
    renameDraft = ''
  }

  function commitRename() {
    const id = renamingSectionId
    if (!id) return
    const label = renameDraft.trim()
    cancelRename()
    if (!label) return
    setDoc({ ...currentDoc, sections: currentDoc.sections.map((s) => (s.id === id ? { ...s, label } : s)) })
  }

  // ─── assets, saved sections, AI ────────────────────────────────────────────

  function assetUploaded(asset: OwlStudioAsset) {
    if (!assetList.some((a) => a.id === asset.id)) assetList = [asset, ...assetList]
  }

  /** The saved section a section was taken from (its key is the saved section's id). */
  function savedOf(section: OwlSection): OwlStudioSection | null {
    return savedSections.find((s) => s.key === section.key) ?? null
  }

  function openSave(section: OwlSection) {
    const linked = savedOf(section)
    saveTarget = section
    saveName = linked?.name ?? section.label
    saveDescription = linked?.description ?? ''
    saveError = null
  }

  async function runSave() {
    const section = saveTarget
    if (!section || !saveSection) return
    if (!saveName.trim()) {
      saveError = m.email_section_name_required()
      return
    }
    saveBusy = true
    saveError = null
    const linked = savedOf(section)
    const out = await saveSection({ ...(linked ? { id: linked.key } : {}), name: saveName.trim(), description: saveDescription.trim(), html: section.html })
    saveBusy = false
    if (!out.ok) {
      saveError = out.error
      return
    }
    const entry = out.section
    savedSections = savedSections.some((s) => s.key === entry.key) ? savedSections.map((s) => (s.key === entry.key ? entry : s)) : [entry, ...savedSections]
    // The email's section now comes from the saved one (so a later change can be reapplied to it).
    setDoc({ ...currentDoc, sections: currentDoc.sections.map((s) => (s.id === section.id ? { ...s, key: entry.key, label: entry.name } : s)) })
    saveNotice = linked ? m.email_section_updated({ name: entry.name }) : m.email_section_saved({ name: entry.name })
    saveTarget = null
  }

  /** A finished AI run: the changed email replaces the doc (unsaved), the selection follows. */
  function applyAi(result: OwlAiResult) {
    const target = aiTarget
    setDoc(result.doc)
    if (result.subject && onsubject) onsubject(result.subject)
    if (target?.kind === 'section' && result.doc.sections.some((s) => s.id === target.sectionId)) {
      selectedId = target.sectionId
    } else if (target?.kind !== 'element' || !selectedId || !result.doc.sections.some((s) => s.id === selectedId)) {
      selectedId = result.doc.sections[0]?.id ?? null
    }
    selectedOwlId = target?.kind === 'element' && result.doc.shell.concat(...result.doc.sections.map((s) => s.html)).includes(`${OWL.id}="${target.owlId}"`) ? target.owlId : null
    selectedMarkedEl = null
    refreshInspector()
  }

  /** The image an <img> shows: its slot value, else its src attribute. */
  function imageSrcOf(snap: InspectorSnapshot): string {
    if (snap.slotName) {
      const v = currentDoc.slotValues[snap.owlId] ?? currentDoc.slotValues[snap.slotName]
      if (typeof v === 'string') return v
    }
    return snap.attrRows.find((r) => r.name === 'src')?.value ?? ''
  }

  function setImageSrc(snap: InspectorSnapshot, src: string) {
    if (snap.slotName && snap.slotType === 'image') {
      setSlot(snap.owlId, src)
      refreshInspector()
      return
    }
    const rows = attrRows.some((r) => r.name === 'src') ? attrRows.map((r) => (r.name === 'src' ? { ...r, value: src } : r)) : [...attrRows, { name: 'src', value: src }]
    attrRows = rows
    applyToOwlId(snap.owlId, { attrRows: rows })
  }

  /** A section's rendered root as a document for its thumbnail (sandboxed iframe, scaled). */
  function thumbDoc(sectionId: string): string {
    const html = preview?.sectionHtml[sectionId]
    return html ? `<!DOCTYPE html><html><body style="margin:0;background:#fff">${html}</body></html>` : ''
  }

  const iconButton = 'text-muted-foreground disabled:opacity-30'
  const fieldClass = 'h-7 min-w-0 rounded-md border border-input bg-transparent px-1.5 text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring'
</script>

<div class="grid gap-4 @5xl:grid-cols-[260px_minmax(0,1fr)_320px] @5xl:items-start" data-testid="owl-studio">
  <!-- Sections -->
  <section
    class="rounded-lg border border-border p-3 xl:sticky xl:top-4 xl:max-h-[calc(100dvh-2rem)] xl:overflow-y-auto"
    aria-labelledby="owl-sections-heading"
  >
    <div class="mb-2 flex items-center justify-between gap-2">
      <Heading level={3} as="h2" id="owl-sections-heading" class="flex items-center gap-2">
        <Layers class="size-4 text-muted-foreground" />
        {m.email_owl_sections()}
      </Heading>
      <div class="flex items-center gap-1">
        {#if aiEndpoint && canEdit}
          <Button variant="outline" onclick={() => (aiTarget = { kind: 'email' })} title={m.email_ai_open_email()} data-testid="owl-ai">
            <Sparkles />
            {m.email_ai_button()}
          </Button>
        {/if}
        <Button variant="outline" onclick={() => (addOpen = !addOpen)} aria-expanded={addOpen} data-testid="owl-add">
          <Plus />
          {m.email_owl_add()}
        </Button>
      </div>
    </div>
    {#if saveNotice}<p class="mb-2 text-xs text-muted-foreground" role="status" data-testid="owl-section-saved">{saveNotice}</p>{/if}

    {#if addOpen}
      <div class="mb-3 max-h-72 space-y-0.5 overflow-auto rounded-md border border-border p-1.5" data-testid="owl-library">
        {#if savedSections.length > 0}
          <p class="px-1.5 py-1 text-xs font-medium text-muted-foreground">{m.email_owl_saved_sections()}</p>
          {#each savedSections as saved (saved.key)}
            <Item.Root size="xs">
              {#snippet child({ props })}
                <button {...props} type="button" onclick={() => addSection(saved)} data-testid={`owl-saved-${saved.key}`}>
                  <Item.Content class="text-left">
                    <Item.Title>{saved.name}</Item.Title>
                    {#if saved.description}<Item.Description>{saved.description}</Item.Description>{/if}
                  </Item.Content>
                </button>
              {/snippet}
            </Item.Root>
          {/each}
        {/if}
        <p class="px-1.5 py-1 text-xs font-medium text-muted-foreground">{m.email_owl_library()}</p>
        {#each library as starter (starter.key)}
          <Item.Root size="xs">
            {#snippet child({ props })}
              <button {...props} type="button" onclick={() => addSection(starter)} data-testid={`owl-library-${starter.key}`}>
                <Item.Content class="text-left">
                  <Item.Title>{starter.name}</Item.Title>
                  {#if starter.description}<Item.Description>{starter.description}</Item.Description>{/if}
                </Item.Content>
              </button>
            {/snippet}
          </Item.Root>
        {/each}
      </div>
    {/if}

    <label class="mb-3 grid gap-1 text-xs">
      <span class="font-medium">{m.email_owl_preheader()}</span>
      <Input
        value={currentDoc.preheader ?? ''}
        oninput={(e) => setPreheader(e.currentTarget.value)}
        class="h-8 text-xs"
        data-testid="owl-preheader"
      />
      <span class="text-muted-foreground">{m.email_owl_preheader_help()}</span>
    </label>

    <ul class="space-y-1" data-testid="owl-section-list">
      {#if emailBackdrop}
        <li>
          <button
            type="button"
            class="flex w-full items-center gap-2 rounded-md border p-1.5 text-left {selectedIsEmailBackdrop ? 'border-ring bg-muted/60' : 'border-border hover:bg-muted/40'}"
            onclick={() => selectShellPart(emailBackdrop?.owlId)}
          >
            <span class="size-4 shrink-0 rounded-sm border border-border" style:background-color={emailBackdropColor} aria-hidden="true"></span>
            <span class="min-w-0 flex-1 truncate text-sm">{m.email_owl_backdrop()}</span>
            <span class="font-mono text-xs text-muted-foreground">{emailBackdropColor}</span>
          </button>
        </li>
      {/if}
      {#if emailContainer}
        <li>
          <button
            type="button"
            class="flex w-full items-center gap-2 rounded-md border p-1.5 text-left {selectedIsEmailContainer ? 'border-ring bg-muted/60' : 'border-border hover:bg-muted/40'}"
            onclick={() => selectShellPart(emailContainer?.owlId)}
          >
            <span class="size-4 shrink-0 rounded-sm border border-border" style:background-color={emailContainerColor} aria-hidden="true"></span>
            <span class="min-w-0 flex-1 truncate text-sm">{m.email_owl_container()}</span>
            <span class="font-mono text-xs text-muted-foreground">{emailContainerColor}</span>
          </button>
        </li>
      {/if}
      {#if currentDoc.sections.length === 0}
        <li class="py-4 text-center text-sm text-muted-foreground">{m.email_owl_no_sections()}</li>
      {/if}
      {#each currentDoc.sections as section, i (section.id)}
        {@const thumb = thumbDoc(section.id)}
        <li>
          <div
            class="rounded-md border p-1.5 {selectedId === section.id && !selectedIsShell ? 'border-ring bg-muted/60' : 'border-border hover:bg-muted/40'}"
            data-testid={`owl-section-${i}`}
          >
            <div class="flex items-start gap-2">
              {#if thumb}
                <div class="relative h-14 w-20 shrink-0 overflow-hidden rounded-sm border border-border bg-white" aria-hidden="true">
                  <iframe
                    title=""
                    tabindex="-1"
                    sandbox=""
                    srcdoc={thumb}
                    class="pointer-events-none absolute top-0 left-0 h-[480px] w-[620px] origin-top-left scale-[0.13] border-0"
                  ></iframe>
                </div>
              {/if}
              <div class="min-w-0 flex-1">
                {#if renamingSectionId === section.id}
                  <input
                    bind:this={renameInputEl}
                    bind:value={renameDraft}
                    type="text"
                    aria-label={m.email_owl_section_name()}
                    class="{fieldClass} w-full text-sm"
                    onkeydown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        commitRename()
                      } else if (e.key === 'Escape') {
                        e.preventDefault()
                        cancelRename()
                      }
                    }}
                    onblur={commitRename}
                  />
                {:else}
                  <button
                    type="button"
                    class="w-full truncate px-1 text-left text-sm"
                    onclick={() => selectSection(section)}
                    ondblclick={() => startRename(section)}
                    title={m.email_owl_rename_hint({ label: section.label })}
                  >
                    {section.label}
                  </button>
                {/if}
                <div class="flex items-center">
                  <Button variant="ghost" size="icon-xs" class={iconButton} aria-label={m.email_owl_rename()} title={m.email_owl_rename()} onclick={() => startRename(section)}><Pencil /></Button>
                  <Button variant="ghost" size="icon-xs" class={iconButton} aria-label={m.email_owl_move_up()} title={m.email_owl_move_up()} disabled={i === 0} onclick={() => moveSection(section.id, -1)}><ChevronUp /></Button>
                  <Button variant="ghost" size="icon-xs" class={iconButton} aria-label={m.email_owl_move_down()} title={m.email_owl_move_down()} disabled={i === currentDoc.sections.length - 1} onclick={() => moveSection(section.id, 1)}><ChevronDown /></Button>
                  <Button variant="ghost" size="icon-xs" class={iconButton} aria-label={m.email_owl_duplicate()} title={m.email_owl_duplicate()} onclick={() => duplicateSection(section)}><Copy /></Button>
                  {#if canEdit && saveSection}
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      class={iconButton}
                      aria-label={savedOf(section) ? m.email_section_update_button() : m.email_section_save_button()}
                      title={savedOf(section) ? m.email_section_update_button() : m.email_section_save_button()}
                      onclick={() => openSave(section)}
                      data-testid={`owl-save-section-${i}`}><BookmarkPlus /></Button
                    >
                  {/if}
                  {#if aiEndpoint && canEdit}
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      class={iconButton}
                      aria-label={m.email_ai_open_section()}
                      title={m.email_ai_open_section()}
                      onclick={() => {
                        selectSection(section)
                        aiTarget = { kind: 'section', sectionId: section.id, label: section.label }
                      }}
                      data-testid={`owl-ai-section-${i}`}><Sparkles /></Button
                    >
                  {/if}
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    class="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    aria-label={m.email_owl_remove()}
                    title={m.email_owl_remove()}
                    onclick={() => removeSection(section.id)}
                    data-testid={`owl-remove-${i}`}><Trash2 /></Button
                  >
                </div>
              </div>
            </div>
          </div>
        </li>
      {/each}
    </ul>
  </section>

  <!-- Preview -->
  <section class="flex min-w-0 flex-col rounded-lg border border-border p-3" aria-label={m.email_owl_preview_title()}>
    <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
      <div class="inline-flex items-center gap-0.5 rounded-full bg-muted p-0.5" role="group" aria-label={m.email_owl_device()}>
        <Button
          variant={device === 'desktop' ? 'secondary' : 'ghost'}
          size="xs"
          aria-pressed={device === 'desktop'}
          class={device === 'desktop' ? '' : 'text-muted-foreground hover:text-foreground'}
          onclick={() => (device = 'desktop')}><Monitor />{m.email_owl_desktop()}</Button
        >
        <Button
          variant={device === 'mobile' ? 'secondary' : 'ghost'}
          size="xs"
          aria-pressed={device === 'mobile'}
          class={device === 'mobile' ? '' : 'text-muted-foreground hover:text-foreground'}
          onclick={() => (device = 'mobile')}><Smartphone />{m.email_owl_mobile()}</Button
        >
      </div>
      {#if errorCount > 0 || warningCount > 0}
        <Button
          variant={errorCount > 0 ? 'destructive' : 'secondary'}
          size="xs"
          aria-expanded={issuesOpen}
          onclick={() => (issuesOpen = !issuesOpen)}
          data-testid="owl-issues-toggle"
        >
          {#if errorCount > 0}<XCircle />{errorCount === 1 ? m.email_owl_errors_one({ count: errorCount }) : m.email_owl_errors_other({ count: errorCount })}{/if}
          {#if warningCount > 0}<AlertTriangle />{warningCount === 1 ? m.email_owl_warnings_one({ count: warningCount }) : m.email_owl_warnings_other({ count: warningCount })}{/if}
        </Button>
      {/if}
    </div>

    {#if issuesOpen && preview?.issues.length}
      <ul class="mb-2 max-h-40 space-y-0.5 overflow-auto rounded-md border border-border p-1.5 text-xs" data-testid="owl-issues">
        {#each preview.issues as issue, i (`${issue.code}-${i}`)}
          <li>
            <Item.Root size="xs" class="type-small text-left disabled:hover:bg-transparent {issue.severity === 'error' ? 'text-destructive' : 'text-muted-foreground'}">
              {#snippet child({ props })}
                <button {...props} type="button" disabled={!issue.owlId} onclick={() => handleIssueClick(issue)}>
                  <span><span class="font-mono">{issue.code}</span> — {issue.message}</span>
                </button>
              {/snippet}
            </Item.Root>
          </li>
        {/each}
      </ul>
    {/if}

    <div
      bind:this={previewScrollEl}
      class="flex min-h-0 flex-1 justify-center overflow-auto rounded-md bg-muted/40 p-3"
      onpointerleave={() => {
        hoverMarkedEl = null
        syncPreviewOutlines()
      }}
    >
      {#if preview}
        <div class="rounded-md bg-white shadow-sm {device === 'mobile' ? 'w-[390px]' : 'w-full max-w-[680px]'}">
          <!-- allow-same-origin only: the builder reads the rendered DOM to select elements; no script runs. -->
          <iframe
            bind:this={previewIframe}
            title={m.email_owl_preview_title()}
            class="block h-[75vh] min-h-[640px] w-full border-0"
            sandbox="allow-same-origin"
            srcdoc={preview.html}
            onload={handlePreviewLoad}
            data-testid="owl-preview"
          ></iframe>
        </div>
      {:else if !compileError}
        <p class="py-16 text-sm text-muted-foreground">{m.email_owl_preview_loading()}</p>
      {/if}
    </div>
  </section>

  <!-- Inspector -->
  <section
    class="rounded-lg border border-border p-3 xl:sticky xl:top-4 xl:max-h-[calc(100dvh-2rem)] xl:overflow-y-auto"
    aria-labelledby="owl-inspector-heading"
    data-testid="owl-inspector"
  >
    <div class="mb-3 flex items-center justify-between gap-2">
      <Heading level={3} as="h2" id="owl-inspector-heading">
        {inspector ? m.email_owl_element() : selectedSection ? m.email_owl_content() : m.email_owl_details()}
      </Heading>
      {#if inspector}
        <Button variant="link" size="xs" class="h-auto px-0 text-muted-foreground hover:text-foreground" onclick={clearSelection}>
          {m.email_owl_clear_selection()}
        </Button>
      {/if}
    </div>

    {#if inspector}
      <div class="mb-4 space-y-4 border-b border-border pb-4">
        {#if selectedIsEmailContainer}
          <div class="rounded-md bg-muted/50 px-2.5 py-2 text-xs text-muted-foreground">
            <p>{m.email_owl_container_help()}</p>
            <Button variant="link" size="xs" class="mt-1.5 h-auto px-0 text-foreground underline" onclick={clearSectionBackgrounds}>
              {m.email_owl_clear_section_bg()}
            </Button>
            <span class="mt-0.5 block">{m.email_owl_clear_section_bg_help()}</span>
          </div>
        {/if}
        {#if selectedIsEmailBackdrop}
          <p class="rounded-md bg-muted/50 px-2.5 py-2 text-xs text-muted-foreground">{m.email_owl_backdrop_help()}</p>
        {/if}
        <p class="text-xs text-muted-foreground">{m.email_owl_edits_apply()}</p>
        {#if inspectorTokens.length > 0}
          <p class="text-xs text-muted-foreground" data-testid="owl-brand-tokens">{m.email_owl_brand_token_help({ tokens: inspectorTokens.join(', ') })}</p>
        {/if}

        {#if inspector.breadcrumbs.length > 0 && !selectedIsEmailContainer}
          <nav class="flex flex-wrap items-center gap-1 text-xs text-muted-foreground" aria-label={m.email_owl_element()}>
            {#each inspector.breadcrumbs as crumb, i (crumb.owlId)}
              {#if i > 0}<span aria-hidden="true">/</span>{/if}
              <Button
                variant="ghost"
                size="xs"
                class="font-mono {crumb.owlId === selectedOwlId ? 'bg-muted text-foreground' : ''}"
                onpointerenter={() => setBreadcrumbHover(crumb.owlId)}
                onpointerleave={() => setBreadcrumbHover(null)}
                onfocus={() => setBreadcrumbHover(crumb.owlId)}
                onblur={() => setBreadcrumbHover(null)}
                onclick={() => selectOwlId(crumb.owlId, selectedId)}>&lt;{crumb.tag}&gt;</Button
              >
            {/each}
          </nav>
        {/if}

        {#if aiEndpoint && canEdit}
          <Button
            size="xs"
            variant="outline"
            onclick={() => {
              if (inspector) aiTarget = { kind: 'element', owlId: inspector.owlId, label: `<${inspector.tag}>` }
            }}
            data-testid="owl-ai-element"><Sparkles />{m.email_ai_open_element()}</Button
          >
        {/if}

        {#if inspector.tag.toLowerCase() === 'img'}
          {@const snap = inspector}
          <div>
            <p class="mb-1 text-xs font-medium">{m.email_owl_image()}</p>
            <AssetPicker
              value={imageSrcOf(snap)}
              assets={assetList}
              kind={snap.slotName?.startsWith('logo') ? 'logo' : 'image'}
              canUpload={canEdit}
              onpick={(src) => setImageSrc(snap, src)}
              onuploaded={assetUploaded}
              testid="owl-img-picker"
            />
          </div>
        {/if}

        <div>
          <p class="mb-1 text-xs font-medium">{m.email_owl_content()}</p>
          {#if inspector.slotName}
            <p class="mb-1.5 text-xs text-muted-foreground">
              {m.email_owl_slot_info({ name: inspector.slotName, type: inspector.slotType ?? 'text' })}
            </p>
          {/if}
          <Textarea
            rows={2}
            bind:value={textDraft}
            placeholder={m.email_owl_text_placeholder()}
            onchange={applyTextDraft}
            class="min-h-12 text-sm"
            data-testid="owl-content"
          />
          {#if isTextSlot(inspector)}<p class="mt-1 text-xs text-muted-foreground">{m.email_owl_markdown_hint()}</p>{/if}
        </div>

        <div>
          <p class="text-xs font-medium">{m.email_owl_styles()}</p>
          <p class="mb-1.5 text-xs text-muted-foreground">{m.email_owl_styles_help()}</p>
          <div class="space-y-1.5">
            {#each styleRows as row, index (index)}
              {@const kind = styleRowKind(row.prop)}
              <div class="flex flex-wrap items-start gap-1">
                <StylePropertyCombobox bind:value={row.prop} options={cssPropertyOptions} onchange={() => handleStylePropChange(row)} />
                {#if kind === 'color'}
                  <StyleColorCombobox
                    bind:value={row.value}
                    options={colorOptionsForProp(row.prop)}
                    fallback={prefillStyleValue(row.prop)}
                    onchange={applyStyleRows}
                  />
                {:else if kind === 'enum'}
                  <select bind:value={row.value} onchange={applyStyleRows} aria-label={row.prop} class="{fieldClass} flex-1">
                    {#each enumOptions(row.prop) as opt (opt)}<option value={opt}>{opt}</option>{/each}
                  </select>
                {:else}
                  <input bind:value={row.value} onchange={applyStyleRows} aria-label={row.prop} class="{fieldClass} flex-1 font-mono" />
                {/if}
                <Button variant="ghost" size="icon-xs" class={iconButton} aria-label={m.email_owl_remove_row()} onclick={() => removeStyleRow(index)}>×</Button>
              </div>
            {/each}
          </div>
          <Button size="xs" variant="outline" class="mt-2" onclick={addStyleRow}>{m.email_owl_add_property()}</Button>
        </div>

        <div>
          <p class="mb-1.5 text-xs font-medium">{m.email_owl_attributes()}</p>
          <div class="space-y-1.5">
            {#each attrRows as row, index (index)}
              <div class="flex gap-1">
                <input bind:value={row.name} onchange={applyAttrRows} aria-label={m.email_owl_attribute_name()} class="{fieldClass} w-20 shrink-0 font-mono" />
                <input bind:value={row.value} onchange={applyAttrRows} aria-label={m.email_owl_attribute_value()} class="{fieldClass} flex-1 font-mono" />
                <Button variant="ghost" size="icon-xs" class={iconButton} aria-label={m.email_owl_remove_row()} onclick={() => removeAttrRow(index)}>×</Button>
              </div>
            {/each}
          </div>
          <Button size="xs" variant="outline" class="mt-2" onclick={addAttrRow}>{m.email_owl_add_attribute()}</Button>
        </div>

        <div>
          <p class="mb-1.5 text-xs font-medium">{m.email_owl_html_source()}</p>
          <textarea
            rows="5"
            bind:value={rawHtmlDraft}
            spellcheck="false"
            aria-label={m.email_owl_html_source()}
            onkeydown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault()
                applyRawHtml()
              }
            }}
            class="w-full rounded-md border border-input bg-transparent px-2 py-1.5 font-mono text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring"
          ></textarea>
          <div class="mt-1.5 flex items-center gap-2">
            <Button size="xs" onclick={applyRawHtml}>{m.email_owl_apply()}</Button>
            <span class="text-xs text-muted-foreground">{m.email_owl_apply_shortcut()}</span>
          </div>
        </div>
      </div>
    {/if}

    {#if !selectedSection && !selectedIsShell}
      <p class="text-sm text-muted-foreground">{m.email_owl_pick_hint()}</p>
    {:else if selectedSlots.length === 0}
      {#if !inspector}<p class="text-sm text-muted-foreground">{m.email_owl_no_slots_hint()}</p>{/if}
    {:else}
      {#if inspector}<p class="mb-3 text-xs font-medium">{m.email_owl_content_slots()}</p>{/if}
      <div class="space-y-4" data-testid="owl-slots">
        {#each selectedSlots as slot (slot.owlId)}
          {@const value = slotValue(slot)}
          {@const fieldId = `owl-slot-${selectedSection?.id}-${slot.owlId}`}
          <div class="space-y-1.5 {slot.owlId === editOwlId ? 'rounded-md border border-ring p-2' : ''}">
            <div class="flex items-center justify-between gap-2 text-xs">
              <label class="font-medium" for={fieldId}>{slot.label ?? slot.name}</label>
              <Button variant="link" size="xs" class="h-auto px-0 text-muted-foreground hover:text-foreground" onclick={() => selectOwlId(slot.owlId, selectedSection?.id ?? null)}>
                {m.email_owl_select_element()}
              </Button>
            </div>
            {#if slot.type === 'text'}
              <Textarea
                id={fieldId}
                rows={3}
                value={typeof value === 'string' ? value : ''}
                oninput={(e) => setSlot(slot.owlId, e.currentTarget.value)}
                class="text-sm"
                data-testid={`owl-slot-${slot.name}`}
              />
              <p class="text-xs text-muted-foreground">{m.email_owl_markdown_hint()}</p>
            {:else if slot.type === 'url'}
              <Input
                id={fieldId}
                type="url"
                value={typeof value === 'string' ? value : ''}
                placeholder="https://"
                oninput={(e) => setSlot(slot.owlId, e.currentTarget.value)}
                data-testid={`owl-slot-${slot.name}`}
              />
            {:else if slot.type === 'image'}
              <AssetPicker
                value={typeof value === 'string' ? value : ''}
                assets={assetList}
                kind={slot.name.startsWith('logo') ? 'logo' : 'image'}
                canUpload={canEdit}
                onpick={(src) => setSlot(slot.owlId, src)}
                onuploaded={assetUploaded}
                testid={`owl-slot-${slot.name}`}
              />
              <p class="text-xs text-muted-foreground">{m.email_owl_image_hint()}</p>
            {:else if slot.type === 'color'}
              <StyleColorCombobox
                value={typeof value === 'string' ? value : ''}
                options={colorOptions}
                fallback={brandTokens.primary ?? ''}
                onchange={(next) => setSlot(slot.owlId, next)}
              />
            {:else if slot.type === 'boolean'}
              <label class="flex items-center gap-2 text-sm">
                <input
                  id={fieldId}
                  type="checkbox"
                  checked={value !== false}
                  onchange={(e) => setSlot(slot.owlId, e.currentTarget.checked ? null : false)}
                />
                {m.email_owl_show_block()}
              </label>
            {/if}
          </div>
        {/each}
      </div>
    {/if}
  </section>
</div>

{#if aiTarget && aiEndpoint}
  {#key aiTarget}
  <OwlAiDialog
    target={aiTarget}
    endpoint={aiEndpoint}
    {name}
    {subject}
    {description}
    getDoc={() => currentDoc}
    onapply={applyAi}
    onclose={() => (aiTarget = null)}
  />
  {/key}
{/if}

{#if saveTarget}
  <Dialog.Root
    open={true}
    onOpenChange={(open) => {
      if (!open && !saveBusy) saveTarget = null
    }}
  >
    <Dialog.Content class="max-w-md grid-cols-[minmax(0,1fr)]" data-testid="owl-save-section-dialog">
      <Dialog.Header>
        <Dialog.Title>{saveTarget && savedOf(saveTarget) ? m.email_section_update_title() : m.email_section_save_title()}</Dialog.Title>
        <Dialog.Description>{m.email_section_save_intro()}</Dialog.Description>
      </Dialog.Header>
      <label class="grid gap-1.5 text-sm">
        <span class="font-medium">{m.coworkers_field_name()}</span>
        <Input bind:value={saveName} disabled={saveBusy} data-testid="owl-save-section-name" />
      </label>
      <label class="grid gap-1.5 text-sm">
        <span class="font-medium">{m.email_section_description()}</span>
        <Textarea rows={2} bind:value={saveDescription} disabled={saveBusy} placeholder={m.email_section_description_placeholder()} />
      </label>
      {#if saveError}<p class="text-sm text-destructive" role="alert">{saveError}</p>{/if}
      <Dialog.Footer>
        <Button variant="outline" disabled={saveBusy} onclick={() => (saveTarget = null)}>{m.email_ai_close()}</Button>
        <Button disabled={saveBusy || !saveName.trim()} onclick={() => void runSave()} data-testid="owl-save-section-confirm">{m.email_section_save_confirm()}</Button>
      </Dialog.Footer>
    </Dialog.Content>
  </Dialog.Root>
{/if}
