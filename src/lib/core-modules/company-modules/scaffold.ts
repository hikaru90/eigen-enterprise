import { KernelError } from '$lib/kernel/errors'
import { APACHE_LICENSE_TEXT, MODULE_SDK_SOURCES } from '$lib/kernel/module-host/sdk-sources'
import { CORE_API_VERSION } from '../../../../contracts/core-api-version'
import { moduleIdSchema, parseModuleManifestYaml } from '../../../../contracts/module-manifest'
import { CORE_API_TOOL_NAMES } from '../../../../contracts/sdk/core-api'

/**
 * `modules.scaffold` (plan/phase-upgrades-u2.md §8, §4.7, D9): a new module's
 * starting files — module.yaml, the Apache-2.0 LICENSE, the vendored SDK
 * (module-runtime, module-transport, test-kernel, module-db, module-egress, and the core tool
 * names of this box's lock), one tool and a test that passes. The module runs under
 * Node 22's type stripping, so it needs no build step and no dependencies.
 */

export const SDK_DIR = 'vendor/eigen-sdk'

/** The README says it plainly: module code is public (§6.6). */
export const PUBLIC_CODE_NOTE =
  'Module code is open source (Apache-2.0) and shared with eigenEnterprise: everything in this folder is published when it is deployed. Never put secrets, customer data or anything private in code — secrets go in permissions.secrets (an admin sets their values), real data goes in the module\'s own tables, small settings in data.*.'

/** Where a module's data goes (plan/phase-module-tables.md), said in the README of every new module. */
export const DATA_NOTE = [
  '## Data',
  '',
  'Real data (rows you add every day and query later: entries, records, history) goes in the module\'s own tables:',
  '',
  '- Write a migration per change in `migrations/NNNN_name.sql` (`migrations/0001_entries.sql`, then `0002_…`). eigenEnterprise runs new ones on every deploy, in the module\'s own Postgres schema. Migrations only add (new tables, new columns, new indexes); a released migration is never edited. Dropping or renaming needs a file whose first line is `-- ee:contract`, one release after the code stopped using it.',
  `- Query them with \`connectModuleDb()\` from \`${SDK_DIR}/module-db.ts\`: \`const db = await connectModuleDb(); await db.query('SELECT * FROM entries WHERE id = $1', [id])\`. Table names need no schema; the module sees only its own tables.`,
  '- Small settings and documents that are worth a history go in `data.*` (JSON files in the company data repo).',
  '- Other modules never read your tables; share data through tools.',
].join('\n')

/** How a module reaches an outside service (approved hosts, plan/phase-upgrades-u2.md D6 as built), said in every README. */
export const NETWORK_NOTE = [
  '## Outside services (approved hosts)',
  '',
  'A module has no network except the hosts it lists. To call an outside API:',
  '',
  '- List every host exactly, with its port, in `module.yaml` `permissions.network`: `network: [\'api.dataforseo.com:443\']`. No wildcards (`*.example.com`), no IP addresses, no local names; each host the API redirects to or loads from needs its own line.',
  '- Adding a host is a widening: the deploy waits until an admin approves it (they see the host names). Removing one needs no approval.',
  '- Then call it with plain `fetch(\'https://api.dataforseo.com/v3/...\')`: the SDK sends it through eigenEnterprise\'s egress proxy. Only https; a host that is not listed, or that resolves to a private address, is refused and the refusal shows in `modules.network`.',
  '- API keys go in `permissions.secrets` (an admin sets the values) and are read from `process.env` — never in code.',
  '- Tests run with no network at all: stub `fetch` in `test.ts`.',
].join('\n')

export type ScaffoldInput = { id: string; name: string; description: string }

const yamlString = (s: string) => JSON.stringify(s)

export function scaffoldFiles(input: ScaffoldInput): { path: string; content: string }[] {
  const idCheck = moduleIdSchema.safeParse(input.id)
  if (!idCheck.success) {
    throw new KernelError('invalid_input', `"${input.id}" is not a module id: ${idCheck.error.issues[0]!.message}`)
  }
  const major = CORE_API_VERSION.split('.')[0]
  const manifest = `manifest: eigen.module/1
id: ${input.id}
name: ${yamlString(input.name)}
version: 0.1.0
description: ${yamlString(input.description)}
license: Apache-2.0
requires: { core-api: '^${major}.0.0' }
runtime: { node: '22' }
build: []
test: [['node', '--experimental-strip-types', 'test.ts']]
start: ['node', '--experimental-strip-types', 'index.ts']
resources: { memoryMb: 128, cpuPercent: 25 }
uses:
  tools: []
  events: []
  slots: []
provides:
  tools:
    - name: hello
      summary: Say hello to someone
      input:
        type: object
        properties:
          name: { type: string, minLength: 1, maxLength: 100 }
        required: [name]
        additionalProperties: false
      output:
        type: object
        properties:
          greeting: { type: string }
        required: [greeting]
        additionalProperties: false
      auditClass: read
      approval: none
  events: []
  slots: []
permissions:
  background: false
  secrets: []
  # Outside hosts this module calls, exactly host:port (an admin approves each new one): ['api.example.com:443']
  network: []
  capabilities: []
`
  const parsed = (() => {
    try {
      return parseModuleManifestYaml(manifest)
    } catch (err) {
      throw new KernelError('invalid_input', `the module's name or description does not fit module.yaml: ${(err as Error).message}`)
    }
  })()
  return [
    { path: 'module.yaml', content: manifest },
    { path: 'LICENSE', content: APACHE_LICENSE_TEXT },
    {
      path: 'package.json',
      content: `${JSON.stringify({ name: `eigen-module-${parsed.id}`, version: '0.1.0', private: true, license: 'Apache-2.0', type: 'module' }, null, 2)}\n`,
    },
    {
      path: 'README.md',
      content: `# ${parsed.name}\n\n${parsed.description}\n\n${PUBLIC_CODE_NOTE}\n\n- \`module.yaml\` declares what the module uses and provides; the kernel enforces it.\n- \`tools.ts\` holds the tools, \`index.ts\` runs them, \`test.ts\` tests them with the in-memory test kernel.\n- \`${SDK_DIR}/\` is the vendored SDK (eem/1, the db helper, the egress hook); do not edit it.\n\n${DATA_NOTE}\n\n${NETWORK_NOTE}\n`,
    },
    {
      path: 'tools.ts',
      content: `import type { ToolHandler } from './${SDK_DIR}/module-runtime.ts'

/** The tools this module provides (module.yaml provides.tools). */
export const tools: Record<string, ToolHandler> = {
  hello: (input) => ({ greeting: \`Hello, \${(input as { name: string }).name}!\` }),
}
`,
    },
    {
      path: 'index.ts',
      content: `import { defineModule } from './${SDK_DIR}/module-runtime.ts'
import { tools } from './tools.ts'

defineModule({ tools }).run()
`,
    },
    {
      path: 'test.ts',
      content: `import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { testKernel } from './${SDK_DIR}/test-kernel.ts'
import { tools } from './tools.ts'

const lockTools = JSON.parse(readFileSync(new URL('./${SDK_DIR}/core-tools.json', import.meta.url), 'utf8'))
const kernel = testKernel({ tools }, { uses: { tools: [] }, lockTools })
assert.deepEqual(await kernel.invoke('hello', { name: 'Ann' }), { greeting: 'Hello, Ann!' })
console.log('ok')
`,
    },
    { path: `${SDK_DIR}/module-runtime.ts`, content: MODULE_SDK_SOURCES['module-runtime.ts'] },
    { path: `${SDK_DIR}/module-transport.ts`, content: MODULE_SDK_SOURCES['module-transport.ts'] },
    { path: `${SDK_DIR}/test-kernel.ts`, content: MODULE_SDK_SOURCES['test-kernel.ts'] },
    { path: `${SDK_DIR}/module-db.ts`, content: MODULE_SDK_SOURCES['module-db.ts'] },
    { path: `${SDK_DIR}/module-egress.ts`, content: MODULE_SDK_SOURCES['module-egress.ts'] },
    { path: `${SDK_DIR}/core-tools.json`, content: `${JSON.stringify([...CORE_API_TOOL_NAMES], null, 2)}\n` },
  ]
}
