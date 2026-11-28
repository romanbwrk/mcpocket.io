import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  mockChatCompletion,
  startMockProvider,
  type MockProvider,
} from "@mcpocket/core/ai/testing/mock-provider"
import { resetRateLimiters } from "@mcpocket/core/api/rate-limit"
import { getStorage, resetStorageSingleton } from "@mcpocket/core/storage"

import * as connectionsRoute from "../connections/route"
import * as executeRoute from "./[id]/execute/route"
import * as endpointsRoute from "./route"

const ADMIN = "admin-secret"
const AGENT = "agent-secret"
const READONLY = "readonly-secret"
let dataDir: string
let provider: MockProvider

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), "mcpocket-ai-exec-routes-"))
  vi.stubEnv("DATA_DIR", dataDir)
  vi.stubEnv("STORAGE_DRIVER", "json")
  vi.stubEnv("MCPOCKET_API_KEYS", `ci:${ADMIN},bot:${AGENT},viewer:${READONLY}`)
  vi.stubEnv("MCPOCKET_API_KEY_ROLES", "bot:agent,viewer:readonly")
  vi.stubEnv("MCPOCKET_ENCRYPTION_KEY", "route-test-encryption-secret")
  await resetStorageSingleton()
  resetRateLimiters()
  provider = await startMockProvider()
})
afterEach(async () => {
  await provider.close()
  await resetStorageSingleton()
  resetRateLimiters()
  vi.unstubAllEnvs()
  await rm(dataDir, { recursive: true, force: true })
})

const req = (url: string, init: RequestInit & { key?: string } = {}) => {
  const { key = ADMIN, ...rest } = init
  const headers = new Headers(rest.headers)
  headers.set("authorization", `Bearer ${key}`)
  if (rest.body) headers.set("content-type", "application/json")
  return new Request(`http://localhost${url}`, { ...rest, headers })
}
const json = (body: unknown) => JSON.stringify(body)
const params = <P>(p: P) => ({ params: Promise.resolve(p) })

async function createEndpoint(body: Record<string, unknown> = {}) {
  const connection = (
    await (
      await connectionsRoute.POST(
        req("/api/ai/connections", {
          method: "POST",
          body: json({ name: "Mock", baseUrl: provider.baseUrl }),
        })
      )
    ).json()
  ).data as { id: string }
  return (
    await (
      await endpointsRoute.POST(
        req("/api/ai/endpoints", {
          method: "POST",
          body: json({
            name: "Classify",
            connectionId: connection.id,
            model: "openai/gpt-4o-mini",
            ...body,
          }),
        })
      )
    ).json()
  ).data as { id: string; slug: string }
}

const execute = (ref: string, body: unknown, key = ADMIN) =>
  executeRoute.POST(
    req(`/api/ai/endpoints/${ref}/execute`, {
      method: "POST",
      key,
      body: json(body),
    }),
    params({ id: ref })
  )

describe("POST /api/ai/endpoints/{id}/execute", () => {
  it("returns the result with execution id, usage, cost and duration", async () => {
    const ep = await createEndpoint({
      outputSchema: {
        type: "object",
        properties: { label: { type: "string" } },
        required: ["label"],
      },
    })
    provider.respond = () => ({
      body: mockChatCompletion(json({ label: "spam" }), {
        prompt_tokens: 20,
        completion_tokens: 3,
        total_tokens: 23,
        cost: 0.00012,
      }),
    })
    const res = await execute(ep.slug, { input: { text: "Buy now!" } }, AGENT)
    expect(res.status).toBe(200)
    const { data } = await res.json()
    expect(data).toMatchObject({
      executionId: expect.any(String),
      endpointId: ep.id,
      status: "succeeded",
      result: { label: "spam" },
      usage: { promptTokens: 20, completionTokens: 3, totalTokens: 23 },
      cost: 0.00012,
      costSource: "provider",
      durationMs: expect.any(Number),
    })
    const storage = await getStorage()
    expect(await storage.aiExecutions.get(data.executionId)).toMatchObject({
      actor: "api_key:bot",
      status: "succeeded",
    })
  })

  it("400 with schema issues (recorded), 403 without the capability, 502 on provider errors", async () => {
    const ep = await createEndpoint({
      inputSchema: {
        type: "object",
        properties: { text: { type: "string" } },
        required: ["text"],
      },
    })
    const invalid = await execute(ep.id, { input: {} })
    expect(invalid.status).toBe(400)
    const { error } = await invalid.json()
    expect(error).toMatchObject({
      code: "validation_error",
      details: {
        executionId: expect.any(String),
        issues: [expect.objectContaining({ keyword: "required" })],
      },
    })
    const storage = await getStorage()
    expect(
      await storage.aiExecutions.get(error.details.executionId)
    ).toMatchObject({ status: "failed", error: { kind: "invalid_input" } })
    expect(provider.requests).toHaveLength(0)

    const forbidden = await execute(ep.id, { input: { text: "x" } }, READONLY)
    expect(forbidden.status).toBe(403)

    provider.respond = () => ({
      status: 500,
      body: { error: { message: "Upstream exploded" } },
    })
    const failed = await execute(ep.id, { input: { text: "x" } })
    expect(failed.status).toBe(502)
    expect((await failed.json()).error).toMatchObject({
      code: "provider_error",
      message: "Upstream exploded",
      details: { kind: "http", status: 500 },
    })
    expect(await storage.aiExecutions.count({ status: "failed" })).toBe(2)

    const missing = await execute("nope", { input: {} })
    expect(missing.status).toBe(404)
  })

  it("text endpoints take a string and return text; anything else is a 400", async () => {
    const ep = await createEndpoint({
      systemPrompt: "Translate to French.",
      inputFormat: "text",
      outputFormat: "text",
    })
    provider.respond = () => ({ body: mockChatCompletion(" Bonjour \n") })
    const res = await execute(ep.slug, { input: "Hello" })
    expect(res.status).toBe(200)
    expect((await res.json()).data.result).toBe("Bonjour")
    const body = provider.requests[0].body as {
      messages: { role: string; content: string }[]
    }
    expect(body.messages[0].content).toMatch(
      /^Translate to French\.\n\nYou are called as an automated API endpoint[\s\S]*Never ask clarifying[\s\S]*Respond in plain text only\.$/
    )
    expect(body.messages[1]).toEqual({ role: "user", content: "Hello" })

    const invalid = await execute(ep.id, { input: { text: "Hello" } })
    expect(invalid.status).toBe(400)
    const { error } = await invalid.json()
    expect(error).toMatchObject({
      code: "validation_error",
      details: { executionId: expect.any(String) },
    })
    const storage = await getStorage()
    expect(
      await storage.aiExecutions.get(error.details.executionId)
    ).toMatchObject({ status: "failed", error: { kind: "invalid_input" } })
    expect(provider.requests).toHaveLength(1)
  })

  it("applies the API key's rate limit", async () => {
    const ep = await createEndpoint()
    vi.stubEnv("MCPOCKET_RATE_LIMIT_PER_MINUTE", "1")
    resetRateLimiters()
    const first = await execute(ep.id, {}, AGENT)
    expect(first.status).toBe(200)
    expect(first.headers.get("ratelimit-limit")).toBe("1")
    const limited = await execute(ep.id, {}, AGENT)
    expect(limited.status).toBe(429)
    const storage = await getStorage()
    expect(await storage.aiExecutions.count()).toBe(1)
  })
})
