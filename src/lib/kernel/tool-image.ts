/**
 * A tool result that carries a picture: top-level `image: { mime, dataB64 }` (contracts/sdk/official/tools.ts,
 * TOOL_IMAGE). Whoever hands a result to a model takes the picture out of the JSON: over MCP it travels as an
 * image the model can look at; where a tool result is text only (the company's assistant), its bytes would be
 * tens of thousands of characters of nothing, so the result says that there is a picture and how large it is.
 */
export type ToolImage = { mime: string; dataB64: string }

/** The picture types a model reads. */
const MODEL_IMAGES: readonly string[] = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']

function imageOf(result: unknown): ToolImage | null {
  if (typeof result !== 'object' || result === null || Array.isArray(result)) return null
  const image = (result as { image?: unknown }).image
  if (typeof image !== 'object' || image === null) return null
  const { mime, dataB64 } = image as { mime?: unknown; dataB64?: unknown }
  return typeof mime === 'string' && typeof dataB64 === 'string' && MODEL_IMAGES.includes(mime) ? { mime, dataB64 } : null
}

export function splitToolImage(result: unknown): { result: unknown; image: ToolImage | null } {
  const image = imageOf(result)
  if (!image) return { result, image: null }
  const { image: _picture, ...rest } = result as Record<string, unknown>
  return { result: rest, image }
}

/** The result for a reader of text: `image` names the picture instead of holding it. */
export function withoutImageBytes(result: unknown): unknown {
  const split = splitToolImage(result)
  if (!split.image) return result
  return { ...(split.result as Record<string, unknown>), image: { mime: split.image.mime, bytes: Math.floor((split.image.dataB64.length * 3) / 4), note: 'The picture itself is not shown here.' } }
}
