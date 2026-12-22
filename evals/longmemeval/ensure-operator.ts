import { insertEvalUserRow } from '$lib/eval/store'
import { llmActiveProvider, llmProviderConfig, userPreference } from '$lib/server/db/schema'
import { assertByokConfigured } from '$lib/server/llm/preferences'
import { withEvalDb } from '../harness/eval-context'
import { resolveLongMemEvalLlm } from './scoring'

export const LONGMEMEVAL_OPERATOR_USER_ID = 'longmemeval-runner'

/** Not the pool's `endpoint`: the benchmark runs the two models named here, whatever the pool holds. */
const LONGMEMEVAL_PROVIDER = 'longmemeval'

const DEFAULT_CHAT_MODEL = 'openai/gpt-4o-mini'
const DEFAULT_EMBEDDING_MODEL = 'qwen/qwen3-embedding-8b'

/**
 * Ensure the LongMemEval operator exists and runs all LLM work on its own endpoint + key
 * (never Eigen platform credits).
 */
export async function ensureLongMemEvalOperatorReady(): Promise<void> {
  const { apiKey, baseUrl } = resolveLongMemEvalLlm()
  const modelChat = process.env.LLM_MODEL_CHAT?.trim() || DEFAULT_CHAT_MODEL
  const modelEmbedding = process.env.LLM_MODEL_EMBEDDING?.trim() || DEFAULT_EMBEDDING_MODEL

  if (!process.env.LLM_MODEL_CHAT?.trim()) {
    process.env.LLM_MODEL_CHAT = modelChat
  }
  if (!process.env.LLM_MODEL_EMBEDDING?.trim()) {
    process.env.LLM_MODEL_EMBEDDING = modelEmbedding
  }

  await insertEvalUserRow(LONGMEMEVAL_OPERATOR_USER_ID, 'LongMemEval Runner')

  await withEvalDb(LONGMEMEVAL_OPERATOR_USER_ID, async (db) => {
    await db
      .insert(llmProviderConfig)
      .values({
        userId: LONGMEMEVAL_OPERATOR_USER_ID,
        provider: LONGMEMEVAL_PROVIDER,
        baseUrl,
        apiKey,
        modelChat,
        modelEmbedding,
      })
      .onConflictDoUpdate({
        target: [llmProviderConfig.userId, llmProviderConfig.provider],
        set: {
          baseUrl,
          apiKey,
          apiKeyEncrypted: null,
          modelChat,
          modelEmbedding,
          updatedAt: new Date(),
        },
      })

    await db
      .insert(llmActiveProvider)
      .values({ userId: LONGMEMEVAL_OPERATOR_USER_ID, provider: LONGMEMEVAL_PROVIDER })
      .onConflictDoUpdate({
        target: llmActiveProvider.userId,
        set: { provider: LONGMEMEVAL_PROVIDER, updatedAt: new Date() },
      })

    await db
      .insert(userPreference)
      .values({ userId: LONGMEMEVAL_OPERATOR_USER_ID, billingMode: 'byok' })
      .onConflictDoUpdate({
        target: userPreference.userId,
        set: { billingMode: 'byok', updatedAt: new Date() },
      })
  })

  await withEvalDb(LONGMEMEVAL_OPERATOR_USER_ID, () =>
    assertByokConfigured(LONGMEMEVAL_OPERATOR_USER_ID),
  )

  console.info(
    `[longmemeval] operator BYOK ready (${new URL(baseUrl).host}, chat=${modelChat}, embed=${modelEmbedding})`,
  )
}
