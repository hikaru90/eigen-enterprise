import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  resetIslandTestHost,
  resetIslandTestProps,
  setIslandTestHost,
  setIslandTestProps,
} from '../../../../contracts/sdk/official/ui/island-test'
import { enhance } from './forms'
import { island, islandHost } from './island.svelte'
import { page } from './state'

// A module repo's component specs (templates/module-repo/vitest.components-setup.ts) read `$app/state`
// through these shims, which throw until island props exist; the SDK's helper sets them as hydrate does.
describe('island test props (eigen-sdk/official/ui/island-test)', () => {
  afterEach(() => resetIslandTestProps())

  it("gives the shims a page as hydrate would: the test page's url, no params, the core's empty component-test data", () => {
    setIslandTestProps()
    expect(page.url.href).toBe(window.location.href)
    expect(page.params).toEqual({})
    expect(page.data).toEqual({})
    expect(page.data.shell).toBeUndefined()
    expect(page.form).toBeNull()
    expect(page.status).toBe(200)
  })

  it('takes overrides, the core layout data merged under the page data as SvelteKit does', () => {
    setIslandTestProps({ data: { n: 1 }, params: { id: 'x' }, coreData: { shell: { assistant: false }, n: 0 } })
    expect(page.params).toEqual({ id: 'x' })
    expect(page.data).toEqual({ shell: { assistant: false }, n: 1 })
  })

  it('resets to before hydrate, so the shims throw again', () => {
    setIslandTestProps()
    resetIslandTestProps()
    expect(island.props).toBeNull()
    expect(island.coreData).toEqual({})
    expect(() => page.data).toThrow(/no island props/)
  })
})

describe('island test host (eigen-sdk/official/ui/island-test)', () => {
  afterEach(() => {
    resetIslandTestHost()
    resetIslandTestProps()
    document.body.innerHTML = ''
  })

  const form = () => {
    const el = document.createElement('form')
    el.setAttribute('action', '?/update')
    el.method = 'POST'
    el.innerHTML = '<input name="name" value="Mara"><input name="tag" value="a"><input name="tag" value="b"><button>Save</button>'
    document.body.append(el)
    return el
  }

  it('records a use:enhance post instead of fetching, and resolves it as success with invalidateAll', async () => {
    setIslandTestProps()
    const host = setIslandTestHost()
    const el = form()
    let result: unknown
    enhance(el, () => ({ result: r }) => {
      result = r
    })
    el.querySelector('button')!.click()
    await vi.waitFor(() => expect(result).toEqual({ type: 'success', status: 200 }))
    expect(host.submissions).toEqual([
      { action: '?/update', fields: { name: ['Mara'], tag: ['a', 'b'] }, submitter: el.querySelector('button') },
    ])
    await expect(host.invalidateAll()).resolves.toBeUndefined()
    await expect(host.goto('/x')).resolves.toBeUndefined()
    host.replaceState('', { open: true })
    expect(host.pageState()).toEqual({ open: true })
    expect(() => host.service('calls.live')).toThrow(expect.objectContaining({ code: 'service_unavailable' }))
  })

  it("sends a submit button's name/value even when the submit callback disables it (disabled={pending})", async () => {
    setIslandTestProps()
    const host = setIslandTestHost()
    const el = document.createElement('form')
    el.setAttribute('action', '?/decide')
    el.innerHTML = '<input type="hidden" name="id" value="6"><button name="status" value="target">Target</button>'
    document.body.append(el)
    const button = el.querySelector('button')!
    let done = false
    enhance(el, () => {
      button.disabled = true
      return async () => {
        done = true
      }
    })
    button.click()
    await vi.waitFor(() => expect(done).toBe(true))
    expect(host.submissions).toEqual([{ action: '?/decide', fields: { id: ['6'], status: ['target'] }, submitter: button }])
  })

  it('takes overrides: a spec returns its own ActionResult', async () => {
    setIslandTestProps()
    setIslandTestHost({ submit: () => Promise.resolve({ type: 'failure', status: 400, data: { error: 'no' } }) })
    const el = form()
    enhance(el)
    el.querySelector('button')!.click()
    await vi.waitFor(() => expect(island.props?.form).toEqual({ error: 'no' }))
  })

  it('reset leaves no host: the shims throw as in production without a core page host', () => {
    setIslandTestHost()
    resetIslandTestHost()
    expect(() => islandHost()).toThrow(/__eigenIslandHost is missing/)
  })
})
