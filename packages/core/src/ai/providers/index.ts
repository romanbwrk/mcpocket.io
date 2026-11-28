import type { AiProviderAdapterId } from "../../domain/schemas"

import { openAiCompatibleAdapter } from "./openai-compatible"
import type { ProviderAdapter } from "./types"

export * from "./types"
export {
  chatCompletionBody,
  openAiCompatibleAdapter,
} from "./openai-compatible"

/** Adapter per `AiConnection.adapter` value. */
export const PROVIDER_ADAPTERS: Record<AiProviderAdapterId, ProviderAdapter> = {
  "openai-compatible": openAiCompatibleAdapter,
}

export function getProviderAdapter(id: AiProviderAdapterId): ProviderAdapter {
  return PROVIDER_ADAPTERS[id]
}
