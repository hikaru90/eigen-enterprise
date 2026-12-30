import { createHash } from 'node:crypto'

/**
 * What an element on the live page really is, read from the page itself: what the app judges before a
 * co-worker may click, fill or choose (src/lib/core-modules/orchestrator/browser/step.ts).
 */
export type ElementFacts = {
  role: string
  /** What the page calls it. Never what is typed in it. */
  name: string
  tag: string
  type: string
  href: string
  form: { method: string; fields: string[] } | null
  /** Clicking it submits a form with method POST. */
  clickPosts: boolean
  /** Pressing Enter in it does. */
  enterPosts: boolean
  /** Text around it on the page. */
  near: string
}

/** The mark of an element as it was judged; the text around it may change meanwhile (a clock, a counter). */
export function seenMark(facts: ElementFacts): string {
  const { near: _near, ...own } = facts
  return createHash('sha256').update(JSON.stringify(own)).digest('hex')
}

/* eslint-disable @typescript-eslint/no-explicit-any -- runs in the page, whose types ee does not carry */
/** Runs in the page, so it stands alone: nothing from outside this function is there. */
export function elementFacts(el: any): ElementFacts {
  const w = el.ownerDocument.defaultView
  const words = (s: unknown, max: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
  // A field named "method" or "elements" hides the form's own property of that name: read it from the prototype.
  const own = (proto: any, key: string, of: any) => Object.getOwnPropertyDescriptor(proto, key)!.get!.call(of)
  const attr = (of: any, key: string): string => w.Element.prototype.getAttribute.call(of, key) ?? ''
  const elementsOf = (form: any): any[] => Array.from(own(w.HTMLFormElement.prototype, 'elements', form))
  const isSubmit = (c: any) =>
    (c.localName === 'button' && own(w.HTMLButtonElement.prototype, 'type', c) === 'submit') ||
    (c.localName === 'input' && ['submit', 'image'].includes(own(w.HTMLInputElement.prototype, 'type', c)))
  const posts = (form: any, button: any) => {
    const said = button ? attr(button, 'formmethod') : ''
    return (said ? said.trim().toLowerCase() : own(w.HTMLFormElement.prototype, 'method', form)) === 'post'
  }
  const submitPosts = (c: any) => isSubmit(c) && !!c.form && posts(c.form, c)

  const near = el.closest('button, input, select, textarea, a, label, summary, [role]') ?? el
  const control = near.localName === 'label' && near.control ? near.control : near
  const form = control.form ?? w.Element.prototype.closest.call(control, 'form')
  const inControl = ['button', 'input', 'select', 'textarea', 'a'].includes(control.localName)
  const defaultButton = form ? (elementsOf(form).find(isSubmit) ?? null) : null
  // The browser clicks the middle of an element: one that only holds a sending button may well press it.
  // And a part of a sending button (or of its label) presses it, whatever role the page gives that part.
  const partOfPost = [el.closest('button, input'), el.closest('label')?.control].some((c) => !!c && submitPosts(c))
  const holdsPost = !inControl && Array.from(control.querySelectorAll('button, input')).some(submitPosts)

  const field = control.localName === 'textarea' || control.localName === 'select' || control.isContentEditable || (control.localName === 'input' && !isSubmit(control) && !['button', 'reset'].includes(control.type))
  const labelled = attr(control, 'aria-labelledby').split(/\s+/).filter(Boolean).map((id: string) => el.ownerDocument.getElementById(id)?.textContent ?? '').join(' ')
  const labels = Array.from((control.labels ?? []) as any[]).map((l: any) => {
    // A label around a select or text area holds its content too.
    const copy = l.cloneNode(true)
    for (const c of copy.querySelectorAll('select, textarea')) c.remove()
    return copy.textContent
  }).join(' ')
  const name =
    words(labelled, 120) || words(attr(control, 'aria-label'), 120) || words(labels, 120) ||
    (field ? '' : words(control.localName === 'input' ? control.value : control.innerText, 120)) ||
    words(attr(control, 'alt') || control.querySelector?.('img[alt]')?.alt, 120) || words(attr(control, 'title') || attr(control, 'placeholder') || attr(control, 'name'), 120)

  let around = control.isContentEditable ? null : control.parentElement
  while (around && around.parentElement && words(around.innerText, 200).length < 200) around = around.parentElement
  return {
    role: attr(control, 'role') || (control.localName === 'a' ? 'link' : control.localName),
    name,
    tag: control.localName,
    type: control.localName === 'button' ? own(w.HTMLButtonElement.prototype, 'type', control) : control.localName === 'input' ? own(w.HTMLInputElement.prototype, 'type', control) : '',
    href: control.localName === 'a' ? String(control.href).slice(0, 500) : '',
    form: form
      ? { method: own(w.HTMLFormElement.prototype, 'method', form), fields: elementsOf(form).map((f) => words(attr(f, 'name'), 60)).filter(Boolean).slice(0, 40) }
      : null,
    clickPosts: submitPosts(control) || partOfPost || holdsPost,
    enterPosts: !!form && posts(form, defaultButton),
    near: words(around?.innerText, 600),
  }
}
