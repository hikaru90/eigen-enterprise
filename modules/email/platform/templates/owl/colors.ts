/**
 * The builder's colour choices: the email brand's colours (templates/brand.ts
 * tokens, already hex), offered beside every colour style. Replaces Owlery's
 * design-system colour extraction. Client-safe.
 */

export type BrandColorOption = { label: string; value: string }

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/

function normalizeHex(value: string): string {
  return value.trim().toLowerCase()
}

/** The brand's colour tokens as options (by token name), deduplicated by value. */
export function brandColorOptions(tokens: Record<string, string>): BrandColorOption[] {
  const seen = new Set<string>()
  const out: BrandColorOption[] = []
  for (const [name, raw] of Object.entries(tokens)) {
    if (!HEX.test(raw.trim())) continue
    const hex = normalizeHex(raw)
    if (seen.has(hex)) continue
    seen.add(hex)
    out.push({ label: name, value: hex })
  }
  return out
}

/** Puts the recommended colour first (added when it is not a brand colour). */
export function orderColorOptions(options: BrandColorOption[], recommended: string): BrandColorOption[] {
  const norm = normalizeHex(recommended)
  if (!norm) return options
  const idx = options.findIndex((o) => o.value === norm)
  if (idx === 0) return options
  if (idx < 0) return [{ label: recommended, value: recommended }, ...options]
  return [options[idx]!, ...options.slice(0, idx), ...options.slice(idx + 1)]
}

/** `<input type="color">` takes #rrggbb only: short hex is expanded, anything else shows black. */
export function hexForColorInput(value: string): string {
  const v = normalizeHex(value)
  if (/^#[0-9a-f]{3}$/.test(v)) return `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`
  if (/^#[0-9a-f]{6}$/.test(v)) return v
  if (/^#[0-9a-f]{8}$/.test(v)) return v.slice(0, 7)
  return '#000000'
}
