/**
 * The gateway's embedding model (Opper → ovhcloud/Qwen3-Embedding-8B) takes ONE input per
 * request: any array of two or more is refused with HTTP 400 "given batch size overflow
 * maximal one" (cerberus, v0.6.10: 32 texts refused on every kernel.tool_search). So the
 * gateway client sends each text of a batch as its own request and stitches the answers
 * back into one OpenAI-shaped response, in input order. Callers keep batching freely.
 */

/** Texts one upstream embedding request carries. */
export const EMBEDDING_UPSTREAM_INPUTS_PER_REQUEST = 1
/** Single-text requests of one batch in flight at once. */
export const EMBEDDING_SPLIT_CONCURRENCY = 8

type EmbeddingBody = { data?: unknown; usage?: { prompt_tokens?: unknown; total_tokens?: unknown } } & Record<string, unknown>

/** Embed `texts` one request each (at most `concurrency` at once); the merged body lists them in input order. */
export async function embedOneByOne(
  texts: string[],
  embedOne: (text: string) => Promise<unknown>,
  concurrency = EMBEDDING_SPLIT_CONCURRENCY,
): Promise<unknown> {
  const bodies: unknown[] = new Array(texts.length)
  let next = 0
  const worker = async () => {
    while (next < texts.length) {
      const i = next++
      bodies[i] = await embedOne(texts[i]!)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, texts.length) }, worker))
  return mergeEmbeddingBodies(bodies)
}

/** One OpenAI-shaped embeddings body from single-input bodies (each must hold exactly one vector). */
export function mergeEmbeddingBodies(bodies: unknown[]): unknown {
  let promptTokens = 0
  let totalTokens = 0
  const data = bodies.map((body, index) => {
    const items = (body as EmbeddingBody | null)?.data
    if (!Array.isArray(items) || items.length !== 1) {
      throw new Error(`LLM embedding: expected one vector for input ${index}, got ${Array.isArray(items) ? items.length : 'none'}`)
    }
    const usage = (body as EmbeddingBody).usage
    if (typeof usage?.prompt_tokens === 'number') promptTokens += usage.prompt_tokens
    if (typeof usage?.total_tokens === 'number') totalTokens += usage.total_tokens
    return { ...(items[0] as object), index }
  })
  const first = (bodies[0] ?? {}) as EmbeddingBody
  return { ...first, data, usage: { prompt_tokens: promptTokens, total_tokens: totalTokens } }
}
