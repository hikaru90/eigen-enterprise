// Hand-written official-module bundle (module-tables spec): tablefix 0.1.0 keeps rows in its own
// schema through ctx.db() (plan/phase-module-tables.md).
import { z } from 'zod'

const VERSION = '0.1.0'
const tool = (name, inputSchema, handler) => ({
  name: `tablefix.${name}`,
  module: 'tablefix',
  summary: `tablefix ${name}`,
  auditClass: 'read',
  inputSchema,
  permission: { roles: ['admin'] },
  handler,
})

export default {
  manifest: {
    id: 'tablefix',
    name: 'Table fixture',
    version: VERSION,
    tools: ['tablefix.add', 'tablefix.count', 'tablefix.read'],
    permissions: { roles: ['admin'] },
  },
  tools: (ctx) => [
    tool('add', z.object({ id: z.string() }).strict(), async (_c, { id }) => {
      await ctx.db()`INSERT INTO items (id) VALUES (${id})`
      return { version: VERSION }
    }),
    tool('count', z.object({}).strict(), async () => {
      const [row] = await ctx.db()`SELECT count(*)::int AS n FROM items`
      return { version: VERSION, n: row.n }
    }),
    // Reads any table by name: the spec proves the role cannot reach past its schema.
    tool('read', z.object({ table: z.string() }).strict(), async (_c, { table }) => {
      const rows = await ctx.db().unsafe(`SELECT * FROM ${table} LIMIT 1`)
      return { rows: rows.length }
    }),
  ],
  routes: [],
}
