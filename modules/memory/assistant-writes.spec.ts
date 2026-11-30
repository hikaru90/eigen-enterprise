import { afterEach, describe, expect, it } from 'vitest'
import { KernelError } from '$lib/kernel/errors'
import { coworkerPrincipal } from '$lib/kernel/principals'
import { bindPortActivations, clearPorts, providePort } from '$lib/module-host/ports'
import type { CoworkersDirectoryPort, CoworkerView } from '$lib/ports/coworkers'
import { COWORKER_OFF, COWORKERS_NOT_RUNNING, liveMemoryWriterOf } from './assistant-writes'

const ctxOf = (id: string) => ({ principal: coworkerPrincipal(id, `coworker-${id}`), requestId: 'r1' })
const card = (over: Partial<CoworkerView>) => ({ id: 'c1', name: 'Ada', enabled: true, removedAt: null, ...over }) as CoworkerView

function provide(get: CoworkersDirectoryPort['get'], on = true) {
  bindPortActivations({ get: async (id) => id === 'coworkers' && on })
  providePort('coworkers.directory', { get } satisfies CoworkersDirectoryPort, 'coworkers')
}

afterEach(() => clearPorts())

describe('a co-worker’s Memory writes: the writer check through coworkers.directory', () => {
  it('a switched-on co-worker writes as itself', async () => {
    provide(async () => card({}))
    await expect(liveMemoryWriterOf(ctxOf('c1'))).resolves.toEqual({ kind: 'coworker', userId: 'c1', name: 'Ada' })
  })

  it('a switched-off co-worker is refused', async () => {
    provide(async () => card({ enabled: false }))
    await expect(liveMemoryWriterOf(ctxOf('c1'))).rejects.toMatchObject({ code: 'permission_denied', message: COWORKER_OFF })
  })

  it('with Co-workers not loaded or switched off, a co-worker principal is refused loudly (it does not work then)', async () => {
    await expect(liveMemoryWriterOf(ctxOf('c1'))).rejects.toMatchObject({ code: 'permission_denied', message: COWORKERS_NOT_RUNNING })
    provide(async () => card({}), false)
    await expect(liveMemoryWriterOf(ctxOf('c1'))).rejects.toBeInstanceOf(KernelError)
    await expect(liveMemoryWriterOf(ctxOf('c1'))).rejects.toMatchObject({ code: 'permission_denied', message: COWORKERS_NOT_RUNNING })
  })

  it('a person never asks the co-workers', async () => {
    await expect(liveMemoryWriterOf({ principal: { id: 'u1', kind: 'human', roles: [] }, requestId: 'r1' } as never)).resolves.toEqual({ kind: 'self', userId: 'u1' })
  })
})
