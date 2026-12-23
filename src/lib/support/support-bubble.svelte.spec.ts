import { expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { helpChat } from './help-chat.svelte'
import SupportBubble from './support-bubble.svelte'

it('loads the widget with the phone menu as its launcher; Help is offered once the widget says so, and opens it', () => {
  const support = { widgetSrc: 'data:text/javascript,', pass: 'p.s', name: 'Ada', email: 'ada@acme.test' }
  const { unmount } = render(SupportBubble, { support })
  const script = document.querySelector<HTMLScriptElement>('script[data-testid="support-widget"]')
  expect(script?.dataset).toMatchObject({ launcher: 'menu', pass: 'p.s', name: 'Ada', email: 'ada@acme.test' })
  expect(helpChat.available).toBe(false)
  window.dispatchEvent(new CustomEvent('ee-support:available'))
  expect(helpChat.available).toBe(true)

  const opened = vi.fn()
  window.addEventListener('ee-support:open', opened, { once: true })
  helpChat.open()
  expect(opened).toHaveBeenCalledOnce()
  unmount()
  expect(document.querySelector('script[data-testid="support-widget"]')).toBeNull()
})
