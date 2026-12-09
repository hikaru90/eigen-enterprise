import { describe, expect, it } from 'vitest'
import { assertHarnessRunAllowed } from './harness-run-key'

describe('assertHarnessRunAllowed', () => {
  it('is a no-op outside the e2e harness build', () => {
    expect(() => assertHarnessRunAllowed(false, {}, 's')).not.toThrow()
  })
  it('throws in the e2e harness build without EE_E2E_HARNESS_RUN=1, naming the sentinel', () => {
    expect(() => assertHarnessRunAllowed(true, {}, 'ee-e2e-harness-build')).toThrow(/ee-e2e-harness-build.*EE_E2E_HARNESS_RUN=1/)
    expect(() => assertHarnessRunAllowed(true, { EE_E2E_HARNESS_RUN: 'true' }, 's')).toThrow()
  })
  it('starts in the e2e harness build with EE_E2E_HARNESS_RUN=1', () => {
    expect(() => assertHarnessRunAllowed(true, { EE_E2E_HARNESS_RUN: '1' }, 's')).not.toThrow()
  })
})
