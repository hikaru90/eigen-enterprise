/** Shared by the "New channel" and "New message" dialogs (Messages). */

export type PickPerson = { id: string; name: string; email: string; image?: string | null; kind?: 'human' | 'coworker' }

/**
 * Wish b6c29603: the dialogs overflowed — no height cap (a long people list pushed the
 * buttons off a phone screen) and grid items that would not shrink below a long email.
 * Kept a gutter inside the viewport on every side, scrolling inside itself.
 */
export const NEW_CONVERSATION_DIALOG_CLASS = 'max-w-md'
/** Inline, so the bounds hold whatever stylesheet loads (the component specs run without Tailwind). */
export const NEW_CONVERSATION_DIALOG_STYLE =
  'width: min(28rem, calc(100vw - 2rem)); max-height: calc(100dvh - 2rem); overflow-y: auto; overflow-x: hidden; grid-template-columns: minmax(0, 1fr)'
/** The form inside: may shrink below its content, and an unbreakable name/email wraps instead of pushing the dialog wider. */
export const NEW_CONVERSATION_FORM_STYLE = 'min-width: 0; overflow-wrap: anywhere'

export const personLabel = (p: { name: string; email: string }) => p.name.trim() || p.email

export function toggle(list: string[], id: string): string[] {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id]
}
