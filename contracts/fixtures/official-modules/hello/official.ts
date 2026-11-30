import { z } from 'zod'
// The hello fixture (plan/phase-module-releases.md §9): the smallest official module, built by
// scripts/module-build and loaded by the core's module host.
import type { ModuleManifest } from '$lib/kernel/modules'
import type { ToolDescriptor } from '$lib/kernel/types'
import { greeting } from './greeting'

const greetInput = z.object({ name: z.string().min(1).max(80) }).strict()

const manifest: ModuleManifest = {
  id: 'hello',
  name: 'Hello',
  version: '0.1.0',
  description:
    'Fixture official module: one page, one form action, one endpoint, one table, one tool.',
  tools: ['hello.greet'],
  permissions: { roles: ['owner', 'admin', 'member'] },
}

function tools(): ToolDescriptor[] {
  return [
    {
      name: 'hello.greet',
      module: 'hello',
      summary: 'Greet someone by name.',
      auditClass: 'read',
      activity: () => 'Greeted someone',
      inputSchema: greetInput,
      permission: { roles: ['owner', 'admin', 'member'] },
      handler: async (_ctx, input) => ({ greeting: greeting(greetInput.parse(input).name) }),
    },
  ]
}

export default { manifest, tools }
