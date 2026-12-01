import { describe, expect, it, vi } from 'vitest'
import { backupDeliveryScope, signInCodeDestination } from './backup-delivery'

describe('signInCodeDestination (Contribute 979cad5c)', () => {
  it('outside the backup scope the code goes to the account itself (no lookup)', async () => {
    const find = vi.fn(async () => 'a@private.test')
    expect(await signInCodeDestination('a@b.co', find)).toEqual({})
    expect(find).not.toHaveBeenCalled()
  })

  it('in the scope: the verified backup address, or nowhere when there is none', async () => {
    expect(
      await backupDeliveryScope.run({ email: 'a@b.co' }, () => signInCodeDestination('A@b.co', async () => 'a@private.test')),
    ).toEqual({ to: 'a@private.test' })
    expect(await backupDeliveryScope.run({ email: 'a@b.co' }, () => signInCodeDestination('a@b.co', async () => null))).toBeNull()
  })

  it('a scope for another address does not reroute this one', async () => {
    expect(
      await backupDeliveryScope.run({ email: 'x@b.co' }, () => signInCodeDestination('a@b.co', async () => 'a@private.test')),
    ).toEqual({})
  })
})
