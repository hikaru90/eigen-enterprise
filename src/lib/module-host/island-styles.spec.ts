import { describe, expect, it, vi } from 'vitest'
import { IslandStyles, type StyleDoc } from './island-styles'

/** A head that takes links; each link loads (or fails) when the test says so. */
function fakeDoc(existing: Array<{ href: string; loaded: boolean }> = []) {
  const added: Array<{ href: string; attrs: Record<string, string>; fire: (type: 'load' | 'error') => void; removed: boolean }> = []
  const doc = {
    head: {
      append: (link: unknown) => added.push(link as (typeof added)[number]),
    },
    querySelectorAll: () =>
      existing.map((e) => ({ getAttribute: () => e.href, sheet: e.loaded ? {} : null })),
    createElement: () => {
      const listeners: Record<string, () => void> = {}
      const link = {
        rel: '',
        href: '',
        attrs: {} as Record<string, string>,
        removed: false,
        setAttribute: (name: string, value: string) => (link.attrs[name] = value),
        addEventListener: (type: string, fn: () => void) => (listeners[type] = fn),
        remove: () => (link.removed = true),
        fire: (type: 'load' | 'error') => listeners[type]?.(),
      }
      return link
    },
  } as unknown as StyleDoc
  return { doc, added }
}

const settled = async (p: Promise<void>) => {
  let done = false
  void p.then(() => (done = true))
  await new Promise((r) => setTimeout(r, 0))
  return done
}

describe("an island page's stylesheets", () => {
  it('the page waits until each one is in, and a stylesheet is linked once for the tab', async () => {
    const { doc, added } = fakeDoc()
    const styles = new IslandStyles(() => doc)
    const ready = styles.ready(['/_modules/calls/1.0.0/client/calls.css'])
    expect(added).toHaveLength(1)
    expect(added[0]).toMatchObject({ rel: 'stylesheet', href: '/_modules/calls/1.0.0/client/calls.css', attrs: { 'data-island-style': '' } })
    expect(await settled(ready)).toBe(false)
    added[0].fire('load')
    expect(await settled(ready)).toBe(true)
    // A second visit (or the hover preload's load, then the click's) links nothing again.
    await styles.ready(['/_modules/calls/1.0.0/client/calls.css'])
    expect(added).toHaveLength(1)
  })

  it('one the server render already linked and loaded is in', async () => {
    const { doc, added } = fakeDoc([{ href: '/a.css', loaded: true }])
    await new IslandStyles(() => doc).ready(['/a.css'])
    expect(added).toHaveLength(0)
  })

  it('a stylesheet that fails is said loudly, the page still shows, and the next visit tries again', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { doc, added } = fakeDoc()
    const styles = new IslandStyles(() => doc)
    const ready = styles.ready(['/b.css'])
    added[0].fire('error')
    expect(await settled(ready)).toBe(true)
    expect(added[0].removed).toBe(true)
    expect(error).toHaveBeenCalledWith(expect.stringContaining('/b.css'))
    void styles.ready(['/b.css'])
    expect(added).toHaveLength(2)
    error.mockRestore()
  })
})
