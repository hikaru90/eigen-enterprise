import { describe, expect, it } from 'vitest'
import { bindTestPageHost, bindTestPageActions } from 'eigen-sdk/official/test-kernel'

// The SDK's page host and page actions (the core's in the app): the one error shape.
bindTestPageHost()
bindTestPageActions()
import { MaterialError } from '../material/types'
import { materialFailure } from './material'

describe('materialFailure', () => {
  it('maps the material errors to their status with a plain sentence and an agent report', async () => {
    const res = materialFailure('Exporting', new MaterialError('unavailable', 'No browser.'))!
    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ message: 'No browser.' })
    expect(materialFailure('x', new MaterialError('not_found', 'none'))!.status).toBe(404)
    expect(materialFailure('x', new MaterialError('upstream', 'later'))!.status).toBe(502)
    expect(materialFailure('x', new MaterialError('invalid', 'no'))!.status).toBe(400)
  })

  it('anything else is not a refusal (the route rethrows it)', () => {
    expect(materialFailure('x', new Error('db down'))).toBeNull()
  })
})
