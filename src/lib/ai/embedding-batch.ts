/**
 * The most texts one gateway embedding call may carry. The gateway's embedding model
 * (Opper → ovhcloud/Qwen3-Embedding-8B on eigenInference) refuses larger batches with
 * HTTP 400 "given batch size overflow maximal one"; 32 is the size the wiki pass has
 * embedded with on that model without an error (brain.wiki, WIKI_EMBED_BATCH), and the
 * tool search's 128 was refused on every call (v0.6.3, one.eigenenterprise.app).
 * That refusal is literal (max ONE input per request, cerberus v0.6.10 refused 32 too): the gateway
 * client now sends each text as its own request (server/llm/embedding-split.ts); this cap only
 * bounds how many texts one caller-side batch hands the gateway.
 * Every caller that embeds many texts at once splits by this. Client-safe (no server imports),
 * so the kernel may use it.
 */
export const EMBEDDING_MAX_INPUTS_PER_CALL = 32
