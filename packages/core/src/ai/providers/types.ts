import type { AiProviderAdapterId } from "../../domain/schemas"

/**
 * Provider adapter interface (ai-endpoints/02). An adapter speaks one wire
 * protocol; a connection (base URL + key + headers) says where. Only the
 * OpenAI-compatible adapter exists today; a non-compatible provider (e.g.
 * Anthropic's native API) would be another implementation of this
 * interface plus a new `AI_PROVIDER_ADAPTERS` value.
 */

/** What an adapter needs from a connection: already decrypted, never persisted. */
export type ProviderTarget = {
  baseUrl: string
  /** Bearer token; null = no Authorization header. */
  apiKey: string | null
  /** Extra headers sent with every request. */
  headers: Record<string, string>
}

export type ChatRole = "system" | "user" | "assistant"
export type ChatMessage = { role: ChatRole; content: string }

/** Generation parameters; unset fields are not sent (provider defaults apply). */
export type GenerationParams = {
  temperature?: number
  maxTokens?: number
  topP?: number
  stop?: string | string[]
  frequencyPenalty?: number
  presencePenalty?: number
  seed?: number
}

/** Structured output request. */
export type ResponseFormat =
  | { type: "json_object" }
  | {
      type: "json_schema"
      /** `^[a-zA-Z0-9_-]{1,64}$` per the OpenAI spec. */
      name: string
      schema: Record<string, unknown>
      strict?: boolean
    }

export type ChatCompletionRequest = {
  model: string
  messages: ChatMessage[]
  params?: GenerationParams
  responseFormat?: ResponseFormat
  /** Provider-specific body fields merged last (e.g. OpenRouter `provider`, `usage`). */
  extraBody?: Record<string, unknown>
}

export type TokenUsage = {
  promptTokens: number | null
  completionTokens: number | null
  totalTokens: number | null
  /** Cost reported by the provider (e.g. OpenRouter `usage.cost`, in credits/USD); null when absent. */
  cost: number | null
}

export type ChatCompletionResult = {
  /** Provider's completion id. */
  id: string | null
  /** Model that actually answered (may differ from the requested alias). */
  model: string | null
  /** Text of the first choice (null when the provider returned none). */
  content: string | null
  finishReason: string | null
  usage: TokenUsage | null
  /** Parsed provider response body, for execution history. */
  raw: unknown
}

export type ProviderModel = {
  id: string
  name: string | null
  contextLength: number | null
}

export type CallOptions = {
  /** Abort after this many ms (default per call: models 15 s, chat 120 s). */
  timeoutMs?: number
  signal?: AbortSignal
}

export interface ProviderAdapter {
  readonly id: AiProviderAdapterId
  readonly label: string
  /** `GET /models`; also used by "test connection". Throws `ProviderError`. */
  listModels(
    target: ProviderTarget,
    options?: CallOptions
  ): Promise<ProviderModel[]>
  /** One non-streaming chat completion. Throws `ProviderError`. */
  chatCompletion(
    target: ProviderTarget,
    request: ChatCompletionRequest,
    options?: CallOptions
  ): Promise<ChatCompletionResult>
}

export type ProviderErrorKind =
  /** Non-2xx response; `status` and `body` are set. */
  | "http"
  /** No response: DNS, connection refused, TLS, … */
  | "network"
  | "timeout"
  /** 2xx but not the expected JSON shape. */
  | "invalid_response"

/**
 * Any failed provider call. `message` carries the provider's own error text
 * when it sent one (`{ error: { message } }`), so it can be shown to users
 * and stored in execution history.
 */
export class ProviderError extends Error {
  constructor(
    readonly kind: ProviderErrorKind,
    message: string,
    readonly status: number | null = null,
    /** Parsed (or truncated text) response body. */
    readonly body: unknown = null,
    options?: { cause?: unknown }
  ) {
    super(message, options)
    this.name = "ProviderError"
  }

  toJSON() {
    return {
      kind: this.kind,
      message: this.message,
      status: this.status,
      body: this.body,
    }
  }
}
