import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { InMemoryActivationStore, ModuleRegistry } from '$lib/kernel/modules'
import { KernelRegistry } from '$lib/kernel/registry'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'
import { createModuleReleaseTools, type ModuleReleasePort } from './tools'

const owner: ToolContext = {
  principal: { id: 'u1', kind: 'human', roles: ['admin'] },
  requestId: 'r',
}
const agent: ToolContext = {
  principal: { id: 'a1', kind: 'agent', roles: ['agent'] },
  requestId: 'r',
}

function port(canManage = true): ModuleReleasePort {
  return {
    canManage: vi.fn(async () => canManage),
    status: vi.fn(async () => ({ modules: [] })),
    install: vi.fn(async (id: string, version: string) => ({
      id,
      version,
      previousVersion: '0.1.0',
    })),
    rollback: vi.fn(async (id: string) => ({ id, version: '0.1.0', previousVersion: '0.2.0' })),
    available: vi.fn(async (id: string) => ({
      id,
      source: 'github.com/o/r',
      released: ['0.1.0', '0.3.0'],
      local: ['0.1.0'],
    })),
  }
}
const toolOf = (p: ModuleReleasePort, name: string) =>
  createModuleReleaseTools({ port: p }).find((t) => t.name === name)!

describe('kernel.module_release_* tools', () => {
  it('install and rollback always wait for approval; status is a read', () => {
    const tools = createModuleReleaseTools({ port: port() })
    expect(tools.map((t) => [t.name, t.auditClass, t.approvalAlways ?? false])).toEqual([
      ['kernel.module_release_status', 'read', false],
      ['kernel.module_release_install', 'mutate', true],
      ['kernel.module_release_rollback', 'mutate', true],
      ['kernel.module_release_available', 'read', false],
    ])
  })

  it('available lists the released and the local versions of one module, for the owner or an admin', async () => {
    const p = port()
    expect(
      await toolOf(p, 'kernel.module_release_available').handler(owner, { id: 'relfix' }),
    ).toEqual({
      id: 'relfix',
      source: 'github.com/o/r',
      released: ['0.1.0', '0.3.0'],
      local: ['0.1.0'],
    })
    expect(p.available).toHaveBeenCalledWith('relfix')
    await expect(
      toolOf(port(false), 'kernel.module_release_available').handler(owner, { id: 'relfix' }),
    ).rejects.toThrow(/Only the owner or an admin/)
  })

  it('runs as the person, recorded as human:<id>', async () => {
    const p = port()
    expect(
      await toolOf(p, 'kernel.module_release_install').handler(owner, {
        id: 'relfix',
        version: '0.2.0',
      }),
    ).toEqual({
      id: 'relfix',
      version: '0.2.0',
      previousVersion: '0.1.0',
    })
    expect(p.install).toHaveBeenCalledWith('relfix', '0.2.0', 'human:u1')
    await toolOf(p, 'kernel.module_release_rollback').handler(owner, { id: 'relfix' })
    expect(p.rollback).toHaveBeenCalledWith('relfix', 'human:u1')
  })

  it('refuses no person, and a person who is not owner or admin', async () => {
    await expect(toolOf(port(), 'kernel.module_release_status').handler(agent, {})).rejects.toThrow(
      /runs as no person/,
    )
    await expect(
      toolOf(port(false), 'kernel.module_release_status').handler(owner, {}),
    ).rejects.toThrow(/Only the owner or an admin/)
  })
})

describe('unregistering: only official (loader) and company modules', () => {
  const tool = (name: string, module: string): ToolDescriptor => ({
    name,
    module,
    summary: 's',
    auditClass: 'read',
    inputSchema: z.object({}),
    permission: { roles: ['admin'] },
    handler: async () => ({}),
  })

  it('removes a removable tool and an official manifest; a core one stays refused', () => {
    const registry = new KernelRegistry()
    const modules = new ModuleRegistry(new InMemoryActivationStore())
    modules.register({
      id: 'core',
      name: 'Core',
      version: '1.0.0',
      tools: ['core.a'],
      permissions: { roles: ['admin'] },
    })
    modules.registerOfficialModule({
      id: 'off',
      name: 'Off',
      version: '1.0.0',
      tools: ['off.a'],
      permissions: { roles: ['admin'] },
    })
    registry.register(tool('core.a', 'core'))
    registry.register(tool('off.a', 'off'), { removable: true })

    expect(() => registry.unregister('core.a')).toThrow(/belongs to core module core/)
    expect(() => modules.unregisterOfficialModule('core')).toThrow(/not an official module/)
    registry.unregister('off.a')
    modules.unregisterOfficialModule('off')
    expect(registry.get('off.a')).toBeUndefined()
    expect(modules.get('off')).toBeUndefined()
    expect(modules.ownerOfNamespace('off')).toBeUndefined()
  })
})
