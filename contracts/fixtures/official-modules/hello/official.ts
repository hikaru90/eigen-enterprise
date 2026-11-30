import { z } from 'zod'
// The hello fixture (plan/phase-module-releases.md §9, §11): the smallest official module, built by
// scripts/module-build and loaded by the core's module host.
import type { ModuleManifest } from '$lib/kernel/modules'
import type { ToolDescriptor } from '$lib/kernel/types'
import type { OfficialModuleContext } from '$lib/module-host/context'
import type { HelloGreeter } from '$lib/ports/hello'
import { greeting } from './greeting'

const greetInput = z.object({ name: z.string().min(1).max(80) }).strict()

const manifest: ModuleManifest = {
  id: 'hello',
  name: 'Hello',
  version: '0.1.0',
  description:
    'Fixture official module: one page, one form action, one endpoint, one table, one tool, one port, one embed.',
  tools: ['hello.greet'],
  permissions: { roles: ['owner', 'admin', 'member'] },
}

/** The port hello provides (§11): `hello.greeter`. */
function ports(): Record<string, unknown> {
  const greeter: HelloGreeter = { greet: greeting }
  return { 'hello.greeter': greeter }
}

function tools(ctx: OfficialModuleContext): ToolDescriptor[] {
  return [
    {
      name: 'hello.greet',
      module: 'hello',
      summary: 'Greet someone by name.',
      auditClass: 'read',
      activity: () => 'Greeted someone',
      inputSchema: greetInput,
      permission: { roles: ['owner', 'admin', 'member'] },
      // Through the port, looked up at call time (proves §11's call-time lookup).
      handler: async (_ctx, input) => {
        const greeter = await ctx.ports.get<HelloGreeter>('hello.greeter')
        return { greeting: greeter.greet(greetInput.parse(input).name) }
      },
    },
  ]
}

export default { manifest, tools, ports }
