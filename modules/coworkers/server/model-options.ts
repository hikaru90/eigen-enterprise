import type { ModuleAiSource as SlotSource } from 'eigen-sdk/official'
import { coworkersHost } from './host'
import { chatModelOption, type ChatModelOption } from '../published/model-family'

/**
 * The models a co-worker may be given in the forms (wish cd140a7a, 2026-11-28): none on
 * eigenInference, which runs every co-worker on the pool's chat pick and names no model; the
 * pool's chat models on the company's own key. coworkers.create / update refuse a model_id on
 * eigenInference the same way (modules/coworkers/tools.ts).
 */
export function coworkerModelOptions(source: SlotSource, chatModels: () => Array<{ id: string; note: string; recommended: boolean }>): ChatModelOption[] {
  return source === 'eigeninference' ? [] : chatModels().map(chatModelOption)
}

/** The live company's options (Settings → AI decides the source). */
export async function liveCoworkerModelOptions(): Promise<ChatModelOption[]> {
  const runtime = coworkersHost()
  return coworkerModelOptions(await runtime.aiSource(), () => runtime.models.chatModels())
}
