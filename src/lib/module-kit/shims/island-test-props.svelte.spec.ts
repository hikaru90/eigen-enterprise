import { afterEach, describe, expect, it } from 'vitest'
import { resetIslandTestProps, setIslandTestProps } from '../../../../contracts/sdk/official/ui/island-test'
import { island } from './island.svelte'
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
