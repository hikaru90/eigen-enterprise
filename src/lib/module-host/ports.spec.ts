import { afterEach, describe, expect, it } from 'vitest'
import { KernelError } from '$lib/kernel/errors'
import { InMemoryActivationStore } from '$lib/kernel/modules'
import {
  bindPortActivations,
  clearPorts,
  getPort,
  onPortChange,
  portAccess,
  providedPorts,
  providePort,
  withdrawPorts,
} from './ports'

type Greeter = { greet: (n: string) => string }
const greeter = (word: string): Greeter => ({ greet: (n) => `${word}, ${n}!` })

afterEach(() => clearPorts())

async function code(p: Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await p
  } catch (err) {
    if (err instanceof KernelError) return { code: err.code, message: err.message }
    throw err
  }
  throw new Error('expected a KernelError')
}

describe('onPortChange (a consumer re-acquires on a provider change)', () => {
  afterEach(() => clearPorts())
  it('fires when the port is provided, re-provided with a new impl and withdrawn; not for the same impl; stops on unsubscribe', () => {
    const seen: string[] = []
    const off = onPortChange('hello.greeter', () => seen.push('changed'))
    onPortChange('hello.other', () => seen.push('other'))
    const v1 = greeter('Hi')
    providePort('hello.greeter', v1, 'hello')
    providePort('hello.greeter', v1, 'hello')
    providePort('hello.greeter', greeter('Hey'), 'hello')
    withdrawPorts('hello')
    expect(seen).toEqual(['changed', 'changed', 'changed'])
    off()
    providePort('hello.greeter', v1, 'hello')
    expect(seen).toHaveLength(3)
  })
})

describe('port registry (plan/phase-module-releases.md §11)', () => {
  it('provides, gets (provider on) and withdraws a port', async () => {
    const activations = new InMemoryActivationStore()
    await activations.set('hello', true)
    providePort('hello.greeter', greeter('Hello'), 'hello')
    expect((await getPort<Greeter>('hello.greeter', activations)).greet('Ada')).toBe('Hello, Ada!')
    expect(providedPorts('hello')).toEqual(['hello.greeter'])
    expect(withdrawPorts('hello')).toEqual(['hello.greeter'])
    expect(await code(getPort('hello.greeter', activations))).toEqual({
      code: 'port_unavailable',
      message:
        'Port hello.greeter is not available: no loaded module provides it (is module hello installed?).',
    })
  })

  it('a switched-off provider makes the port unavailable, with a sentence', async () => {
    const activations = new InMemoryActivationStore()
    providePort('hello.greeter', greeter('Hello'), 'hello')
    expect(await code(getPort('hello.greeter', activations))).toEqual({
      code: 'port_unavailable',
      message:
        'Port hello.greeter is not available: module hello, which provides it, is switched off.',
    })
  })

  it('ctx.ports.get resolves at call time: a provider swap is picked up by the next call', async () => {
    const activations = new InMemoryActivationStore()
    await activations.set('hello', true)
    const ports = portAccess(activations)
    providePort('hello.greeter', greeter('Hello'), 'hello')
    expect((await ports.get<Greeter>('hello.greeter')).greet('Bo')).toBe('Hello, Bo!')
    withdrawPorts('hello')
    providePort('hello.greeter', greeter('Hi'), 'hello')
    expect((await ports.get<Greeter>('hello.greeter')).greet('Bo')).toBe('Hi, Bo!')
  })

  it('getPort without a store uses the bound one; none bound fails loud', async () => {
    providePort('hello.greeter', greeter('Hello'), 'hello')
    await expect(getPort('hello.greeter')).rejects.toThrow(/no activation store is bound/)
    const activations = new InMemoryActivationStore()
    await activations.set('hello', true)
    bindPortActivations(activations)
    expect((await getPort<Greeter>('hello.greeter')).greet('Cy')).toBe('Hello, Cy!')
  })

  it('refuses a name outside the provider, a port held by another module, and no implementation', () => {
    expect(() => providePort('drive.greeter', greeter('x'), 'hello')).toThrow(
      /hello cannot provide port "drive.greeter"/,
    )
    expect(() => providePort('hello', greeter('x'), 'hello')).toThrow(/<provider-id>.<name>/)
    expect(() => providePort('hello.greeter', undefined, 'hello')).toThrow(/no implementation/)
    providePort('hello.greeter', greeter('x'), 'hello')
    // Same provider: replaced (a swap); the name rule keeps other modules out of hello.*.
    providePort('hello.greeter', greeter('y'), 'hello')
    expect(providedPorts('hello')).toEqual(['hello.greeter'])
  })
})
