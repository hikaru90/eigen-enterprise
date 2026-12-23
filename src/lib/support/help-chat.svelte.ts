/**
 * "Help from eigenEnterprise" as the app's own entry (owner 2026-12-23: on phones the floating bubble
 * lay on the assistant's send button). The Support widget says when its chat can be opened
 * (`ee-support:available`: the look loaded, the pass was accepted) and opens it when asked
 * (`ee-support:open`). Until then there is no entry, so it never leads nowhere. One per page load,
 * like the widget itself.
 */
class HelpChat {
  available = $state(false)

  /** Listen for the widget; returns the stop. */
  listen(): () => void {
    const on = () => (this.available = true)
    window.addEventListener('ee-support:available', on)
    return () => window.removeEventListener('ee-support:available', on)
  }

  open(): void {
    window.dispatchEvent(new CustomEvent('ee-support:open'))
  }
}

export const helpChat = new HelpChat()
