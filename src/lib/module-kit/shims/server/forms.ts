/**
 * `$app/forms` in a module's SERVER bundle: inert. `enhance` is an action that does nothing on the
 * server (the browser's island shim enhances the form); `applyAction` does nothing; `deserialize`
 * parses like SvelteKit's (devalue-encoded `data`, no custom transport).
 */
import { parse } from 'devalue'

export function enhance(_form: unknown, _submit?: unknown): { destroy: () => void } {
  return { destroy: () => {} }
}

export async function applyAction(_result: unknown): Promise<void> {}

export function deserialize(result: string): Record<string, unknown> {
  const parsed = JSON.parse(result) as Record<string, unknown>
  if (typeof parsed.data === 'string') parsed.data = parse(parsed.data)
  return parsed
}
