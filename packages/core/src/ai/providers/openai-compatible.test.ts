import { randomBytes } from "node:crypto"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import {
  encryptionKeyFromEnv,
  EncryptionKeyError,
  openSecret,
  sealSecret,
} from "../secret-box"
import {
  mockChatCompletion,
  startMockProvider,
  type MockProvider,
} from "../testing/mock-provider"

import { getProviderAdapter, ProviderError, type ProviderTarget } from "./index"

const adapter = getProviderAdapter("openai-compatible")
let provider: MockProvider
let target: ProviderTarget

beforeEach(async () => {
  provider = await startMockProvider()
  target = {
    baseUrl: provider.baseUrl,
    apiKey: "sk-test-1234",
    headers: { "HTTP-Referer": "https://mcpocket.test", "X-Title": "MCPocket" },
  }
})
afterEach(() => provider.close())

async function providerError(
  promise: Promise<unknown>
): Promise<ProviderError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e
  )
  expect(error).toBeInstanceOf(ProviderError)
  return error as ProviderError
}

describe("OpenAI-compatible adapter", () => {
  it("lists models with bearer auth and extra headers", async () => {
    const models = await adapter.listModels(target)
    expect(models).toEqual([
      { id: "openai/gpt-4o-mini", name: "GPT-4o mini", contextLength: 128000 },
      {
        id: "meta-llama/llama-3.1-8b-instruct",
        name: null,
        contextLength: null,
      },
    ])
    const [request] = provider.requests
    expect(request.method).toBe("GET")
    expect(request.path).toBe("/models")
    expect(request.headers.authorization).toBe("Bearer sk-test-1234")
    expect(request.headers["http-referer"]).toBe("https://mcpocket.test")
    expect(request.headers["x-title"]).toBe("MCPocket")
  })

  it("sends no Authorization header without a key; accepts a bare model array", async () => {
    provider.respond = () => ({ body: [{ id: "llama3" }] })
    const models = await adapter.listModels({ ...target, apiKey: null })
    expect(models.map((m) => m.id)).toEqual(["llama3"])
    expect(provider.requests[0].headers.authorization).toBeUndefined()
  })

  it("reports the provider's error message and status", async () => {
    provider.respond = () => ({
      status: 401,
      body: { error: { message: "No auth credentials found", code: 401 } },
    })
    const error = await providerError(adapter.listModels(target))
    expect(error.kind).toBe("http")
    expect(error.status).toBe(401)
    expect(error.message).toBe("No auth credentials found")
  })

  it("falls back to the text body / status line for non-JSON errors", async () => {
    provider.respond = () => ({ status: 502, body: "upstream down" })
    const error = await providerError(adapter.listModels(target))
    expect(error).toMatchObject({ kind: "http", status: 502 })
    expect(error.message).toBe("upstream down")
  })

  it("rejects 2xx responses that are not a model list", async () => {
    provider.respond = () => ({ body: "<html>login</html>" })
    expect((await providerError(adapter.listModels(target))).kind).toBe(
      "invalid_response"
    )
    provider.respond = () => ({ body: { nope: true } })
    expect((await providerError(adapter.listModels(target))).kind).toBe(
      "invalid_response"
    )
  })

  it("times out", async () => {
    provider.respond = () => ({ delayMs: 500, body: { data: [] } })
    const error = await providerError(
      adapter.listModels(target, { timeoutMs: 50 })
    )
    expect(error.kind).toBe("timeout")
  })

  it("reports unreachable providers as network errors", async () => {
    const url = provider.baseUrl
    await provider.close()
    const error = await providerError(
      adapter.listModels({ ...target, baseUrl: url })
    )
    expect(error.kind).toBe("network")
    provider = await startMockProvider() // for afterEach
  })

  it("runs a chat completion with params and structured output", async () => {
    provider.respond = () => ({
      body: mockChatCompletion('{"ok":true}', {
        prompt_tokens: 12,
        completion_tokens: 3,
        total_tokens: 15,
        cost: 0.00042,
      }),
    })
    const result = await adapter.chatCompletion(target, {
      model: "openai/gpt-4o-mini",
      messages: [
        { role: "system", content: "Answer in JSON" },
        { role: "user", content: "hi" },
      ],
      params: { temperature: 0.2, maxTokens: 100, topP: 0.9, stop: ["\n\n"] },
      responseFormat: {
        type: "json_schema",
        name: "answer",
        schema: { type: "object", properties: { ok: { type: "boolean" } } },
      },
      extraBody: { usage: { include: true } },
    })
    expect(result).toMatchObject({
      id: "chatcmpl-mock",
      model: "openai/gpt-4o-mini",
      content: '{"ok":true}',
      finishReason: "stop",
      usage: {
        promptTokens: 12,
        completionTokens: 3,
        totalTokens: 15,
        cost: 0.00042,
      },
    })
    const request = provider.requests[0]
    expect(request.path).toBe("/chat/completions")
    expect(request.headers.authorization).toBe("Bearer sk-test-1234")
    expect(request.headers["content-type"]).toBe("application/json")
    expect(request.body).toEqual({
      model: "openai/gpt-4o-mini",
      messages: [
        { role: "system", content: "Answer in JSON" },
        { role: "user", content: "hi" },
      ],
      temperature: 0.2,
      max_tokens: 100,
      top_p: 0.9,
      stop: ["\n\n"],
      stream: false,
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "answer",
          schema: { type: "object", properties: { ok: { type: "boolean" } } },
          strict: true,
        },
      },
      usage: { include: true },
    })
  })

  it("treats a 200 with an `error` object as a provider error", async () => {
    provider.respond = () => ({
      body: { error: { message: "Model is overloaded", code: 503 } },
    })
    const error = await providerError(
      adapter.chatCompletion(target, {
        model: "m",
        messages: [{ role: "user", content: "hi" }],
      })
    )
    expect(error).toMatchObject({
      kind: "http",
      status: 503,
      message: "Model is overloaded",
    })
  })

  it("leaves usage and cost empty when the provider omits them", async () => {
    provider.respond = () => ({
      body: {
        choices: [
          {
            message: {
              content: [
                { type: "text", text: "a" },
                { type: "text", text: "b" },
              ],
            },
          },
        ],
      },
    })
    const result = await adapter.chatCompletion(target, {
      model: "m",
      messages: [{ role: "user", content: "hi" }],
    })
    expect(result.content).toBe("ab")
    expect(result.usage).toBeNull()
    expect(result.id).toBeNull()
  })
})

describe("secret box", () => {
  const key = encryptionKeyFromEnv({
    MCPOCKET_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  })!

  it("round-trips and binds the context", () => {
    const sealed = sealSecret("sk-or-v1-secret", key, "conn-1")
    expect(sealed).toMatch(/^v1\./)
    expect(sealed).not.toContain("sk-or")
    expect(sealSecret("sk-or-v1-secret", key, "conn-1")).not.toBe(sealed)
    expect(openSecret(sealed, key, "conn-1")).toBe("sk-or-v1-secret")
    expect(() => openSecret(sealed, key, "conn-2")).toThrow(EncryptionKeyError)
    const other = encryptionKeyFromEnv({
      MCPOCKET_ENCRYPTION_KEY: "another-secret-of-enough-length",
    })!
    expect(() => openSecret(sealed, other, "conn-1")).toThrow(
      EncryptionKeyError
    )
  })

  it("reads the key from the environment", () => {
    expect(encryptionKeyFromEnv({})).toBeNull()
    expect(encryptionKeyFromEnv({ MCPOCKET_ENCRYPTION_KEY: "  " })).toBeNull()
    expect(() =>
      encryptionKeyFromEnv({ MCPOCKET_ENCRYPTION_KEY: "short" })
    ).toThrow(/at least 16/)
  })
})
