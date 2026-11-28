import {
  ProviderError,
  type CallOptions,
  type ChatCompletionRequest,
  type ChatCompletionResult,
  type GenerationParams,
  type ProviderAdapter,
  type ProviderModel,
  type ProviderTarget,
  type TokenUsage,
} from "./types"

/**
 * OpenAI-compatible adapter (ai-endpoints/02): `GET {baseUrl}/models` and
 * `POST {baseUrl}/chat/completions` with `Authorization: Bearer <key>`.
 * Works with OpenRouter, OpenAI, Groq, Together, Ollama (`/v1`), vLLM, …
 */

const MODELS_TIMEOUT_MS = 15_000
const CHAT_TIMEOUT_MS = 120_000
/** Max characters of a non-JSON error body kept in messages / `body`. */
const BODY_EXCERPT = 2000

type Json = Record<string, unknown>

const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v)
const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null
const str = (v: unknown): string | null => (typeof v === "string" ? v : null)

function requestHeaders(target: ProviderTarget, json: boolean): Headers {
  const headers = new Headers(target.headers)
  headers.set("accept", "application/json")
  if (json) headers.set("content-type", "application/json")
  if (target.apiKey) headers.set("authorization", `Bearer ${target.apiKey}`)
  return headers
}

/** The provider's error text: `{ error: { message } }`, `{ error: "…" }`, `{ message }`, or the body excerpt. */
function providerMessage(body: unknown, fallback: string): string {
  if (isObject(body)) {
    const error = body.error
    if (isObject(error) && typeof error.message === "string") {
      return error.message
    }
    if (typeof error === "string") return error
    if (typeof body.message === "string") return body.message
    if (typeof body.detail === "string") return body.detail
  }
  if (typeof body === "string" && body.trim()) return body.trim()
  return fallback
}

async function send(
  url: string,
  init: RequestInit,
  options: CallOptions,
  defaultTimeoutMs: number
): Promise<unknown> {
  const timeoutMs = options.timeoutMs ?? defaultTimeoutMs
  const timeout = AbortSignal.timeout(timeoutMs)
  const signal = options.signal
    ? AbortSignal.any([options.signal, timeout])
    : timeout
  let response: Response
  let text: string
  try {
    response = await fetch(url, { ...init, signal, redirect: "follow" })
    text = await response.text()
  } catch (error) {
    if (timeout.aborted) {
      throw new ProviderError(
        "timeout",
        `Provider did not respond within ${Math.round(timeoutMs / 1000)} s`,
        null,
        null,
        { cause: error }
      )
    }
    if (options.signal?.aborted) throw error
    const cause = (error as { cause?: { code?: string; message?: string } })
      .cause
    const detail = cause?.code ?? cause?.message ?? (error as Error).message
    throw new ProviderError(
      "network",
      `Cannot reach provider at ${new URL(url).origin}: ${detail}`,
      null,
      null,
      { cause: error }
    )
  }
  let body: unknown = text.slice(0, BODY_EXCERPT)
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    // keep the text excerpt
  }
  if (!response.ok) {
    throw new ProviderError(
      "http",
      providerMessage(
        body,
        `Provider returned HTTP ${response.status} ${response.statusText}`.trim()
      ),
      response.status,
      body
    )
  }
  if (!isObject(body) && !Array.isArray(body)) {
    throw new ProviderError(
      "invalid_response",
      "Provider response is not JSON",
      response.status,
      body
    )
  }
  return body
}

function paramsBody(params: GenerationParams = {}): Json {
  const body: Json = {}
  if (params.temperature !== undefined) body.temperature = params.temperature
  if (params.maxTokens !== undefined) body.max_tokens = params.maxTokens
  if (params.topP !== undefined) body.top_p = params.topP
  if (params.stop !== undefined) body.stop = params.stop
  if (params.frequencyPenalty !== undefined) {
    body.frequency_penalty = params.frequencyPenalty
  }
  if (params.presencePenalty !== undefined) {
    body.presence_penalty = params.presencePenalty
  }
  if (params.seed !== undefined) body.seed = params.seed
  return body
}

/** The `/chat/completions` request body. */
export function chatCompletionBody(request: ChatCompletionRequest): Json {
  const body: Json = {
    model: request.model,
    messages: request.messages,
    ...paramsBody(request.params),
    stream: false,
  }
  const format = request.responseFormat
  if (format?.type === "json_object") {
    body.response_format = { type: "json_object" }
  } else if (format?.type === "json_schema") {
    body.response_format = {
      type: "json_schema",
      json_schema: {
        name: format.name,
        schema: format.schema,
        strict: format.strict ?? true,
      },
    }
  }
  return { ...body, ...request.extraBody }
}

function parseUsage(raw: unknown): TokenUsage | null {
  if (!isObject(raw)) return null
  return {
    promptTokens: num(raw.prompt_tokens),
    completionTokens: num(raw.completion_tokens),
    totalTokens: num(raw.total_tokens),
    cost: num(raw.cost),
  }
}

/** Text of a message `content`: a string, or the text parts of an array. */
function contentText(content: unknown): string | null {
  if (typeof content === "string") return content
  if (Array.isArray(content)) {
    const parts = content
      .map((p) => (isObject(p) && typeof p.text === "string" ? p.text : null))
      .filter((p): p is string => p !== null)
    return parts.length ? parts.join("") : null
  }
  return null
}

export const openAiCompatibleAdapter: ProviderAdapter = {
  id: "openai-compatible",
  label: "OpenAI-compatible",

  async listModels(target, options = {}): Promise<ProviderModel[]> {
    const body = await send(
      `${target.baseUrl}/models`,
      { method: "GET", headers: requestHeaders(target, false) },
      options,
      MODELS_TIMEOUT_MS
    )
    // `{ data: [...] }` (OpenAI) or a bare array (some local servers).
    const list = Array.isArray(body)
      ? body
      : isObject(body) && Array.isArray(body.data)
        ? body.data
        : null
    if (!list) {
      throw new ProviderError(
        "invalid_response",
        "Provider /models response has no `data` list",
        200,
        body
      )
    }
    return list
      .filter((m): m is Json => isObject(m) && typeof m.id === "string")
      .map((m) => ({
        id: m.id as string,
        name: str(m.name),
        contextLength: num(m.context_length),
      }))
  },

  async chatCompletion(
    target,
    request,
    options = {}
  ): Promise<ChatCompletionResult> {
    const raw = await send(
      `${target.baseUrl}/chat/completions`,
      {
        method: "POST",
        headers: requestHeaders(target, true),
        body: JSON.stringify(chatCompletionBody(request)),
      },
      options,
      CHAT_TIMEOUT_MS
    )
    if (!isObject(raw)) {
      throw new ProviderError(
        "invalid_response",
        "Provider response is not a JSON object",
        200,
        raw
      )
    }
    // Some providers (OpenRouter) report upstream failures with HTTP 200.
    if (raw.error !== undefined && !Array.isArray(raw.choices)) {
      throw new ProviderError(
        "http",
        providerMessage(raw, "Provider returned an error"),
        num(isObject(raw.error) ? raw.error.code : null),
        raw
      )
    }
    if (!Array.isArray(raw.choices)) {
      throw new ProviderError(
        "invalid_response",
        "Provider response has no `choices`",
        200,
        raw
      )
    }
    const first = raw.choices[0]
    const message = isObject(first) ? first.message : undefined
    return {
      id: str(raw.id),
      model: str(raw.model),
      content: isObject(message) ? contentText(message.content) : null,
      finishReason: isObject(first) ? str(first.finish_reason) : null,
      usage: parseUsage(raw.usage),
      raw,
    }
  },
}
