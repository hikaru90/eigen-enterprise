import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/**
 * "Die Systeme dürfen niemals automatisch eine E-Mail schreiben" (owner): the job that reads arrived
 * mail has no code path to sending. Every file of Email it can load, and every core file those name
 * directly, is followed through static and dynamic imports (types don't run); none of them may be, or
 * name, a file that sends.
 */

const root = resolve(import.meta.dirname, '../../../../..')
const START = ['src/lib/core-modules/email/inbox/triage-live.ts', 'src/lib/core-modules/email/inbox/triage.ts']
/** Everything that hands a mail to a transport, or wires something that does. */
const SENDS = [
  /^src\/lib\/core-modules\/email\/inbox\/(send|draft-send|live|tools|inbound)\.ts$/,
  /^src\/lib\/core-modules\/email\/(owlery|platform)\//,
  /^src\/lib\/core-modules\/email\/tools\.ts$/,
  /^modules\/index\.ts$/,
  /^src\/lib\/server\/(mail|calendar)\//,
  // The registry can run any tool, email.mail_send included.
  /^src\/lib\/server\/(boot|org\/person-run)\.ts$/,
]

function fileOf(spec: string, from: string): string | null {
  const base = spec.startsWith('$lib/') ? join(root, 'src/lib', spec.slice(5)) : spec.startsWith('.') ? resolve(dirname(from), spec) : null
  if (!base) return null
  const hit = [base, `${base}.ts`, join(base, 'index.ts')].find((f) => existsSync(f) && statSync(f).isFile())
  if (!hit) throw new Error(`${relative(root, from)} imports ${spec}, which this spec cannot find`)
  return hit
}

function importsOf(file: string): string[] {
  const out: string[] = []
  const visit = (n: ts.Node) => {
    if (ts.isImportDeclaration(n)) {
      const named = n.importClause?.namedBindings
      const onlyTypes =
        n.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword ||
        (named && ts.isNamedImports(named) && !n.importClause?.name && named.elements.length > 0 && named.elements.every((e) => e.isTypeOnly))
      if (!onlyTypes) out.push((n.moduleSpecifier as ts.StringLiteral).text)
    } else if (ts.isExportDeclaration(n) && n.moduleSpecifier && !n.isTypeOnly) out.push((n.moduleSpecifier as ts.StringLiteral).text)
    else if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const arg = n.arguments[0]!
      if (!ts.isStringLiteral(arg)) throw new Error(`${relative(root, file)} has an import() this spec cannot follow`)
      out.push(arg.text)
    }
    ts.forEachChild(n, visit)
  }
  visit(ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true))
  return out
}

/** Email's own files in full; core files are named but not entered (the gateway, the queue and the database are not the job's code). */
function reachable(start: string[]): Set<string> {
  const seen = new Set<string>()
  const todo = start.map((f) => join(root, f))
  while (todo.length > 0) {
    const file = todo.pop()!
    const name = relative(root, file)
    if (seen.has(name)) continue
    seen.add(name)
    if (!name.startsWith('src/lib/core-modules/email/')) continue
    for (const spec of importsOf(file)) {
      const next = fileOf(spec, file)
      if (next) todo.push(next)
    }
  }
  return seen
}

describe('the job that reads arrived mail', () => {
  it('cannot reach anything that sends mail', () => {
    const files = [...reachable(START)]
    expect(files).toContain('src/lib/core-modules/email/inbox/triage-write.ts')
    expect(files).toContain('src/lib/server/llm/llm-client.ts')
    expect(files.filter((f) => SENDS.some((s) => s.test(f)))).toEqual([])
  })

  it('and the check does see a file that sends', () => {
    expect([...reachable(['src/lib/core-modules/email/inbox/draft-send.ts'])]).toContain('src/lib/core-modules/email/inbox/send.ts')
  })
})
