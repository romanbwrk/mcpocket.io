import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  startMockProvider,
  type MockProvider,
} from "@mcpocket/core/ai/testing/mock-provider"
import { resetRateLimiters } from "@mcpocket/core/api/rate-limit"
import { resetStorageSingleton } from "@mcpocket/core/storage"

import * as connectionRoute from "./[id]/route"
import * as testRoute from "./[id]/test/route"
import * as connectionsRoute from "./route"

const ADMIN = "admin-secret"
const OPERATOR = "operator-secret"
const API_KEY = "sk-provider-key-LAST"
let dataDir: string
let provider: MockProvider

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), "mcpocket-ai-conn-routes-"))
  vi.stubEnv("DATA_DIR", dataDir)
  vi.stubEnv("STORAGE_DRIVER", "json")
  vi.stubEnv("MCPOCKET_API_KEYS", `ci:${ADMIN},ops:${OPERATOR}`)
  vi.stubEnv("MCPOCKET_API_KEY_ROLES", "ops:operator")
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

const createConnection = (body: Record<string, unknown> = {}, key = ADMIN) =>
  connectionsRoute.POST(
    req("/api/ai/connections", {
      method: "POST",
      key,
      body: json({
        name: "OpenRouter",
        baseUrl: provider.baseUrl,
        apiKey: API_KEY,
        headers: { "HTTP-Referer": "https://mcpocket.test" },
        ...body,
      }),
    })
  )

describe("AI connections REST API", () => {
  it("manages connections without ever returning the key", async () => {
    const res = await createConnection()
    expect(res.status).toBe(201)
    const { data } = await res.json()
    expect(data).toMatchObject({
      name: "OpenRouter",
      adapter: "openai-compatible",
      apiKeyMasked: "••••LAST",
    })
    const id = data.id as string

    const list = await (
      await connectionsRoute.GET(req("/api/ai/connections"))
    ).json()
    expect(list.data.map((c: { id: string }) => c.id)).toEqual([id])

    const patched = await connectionRoute.PATCH(
      req(`/api/ai/connections/${id}`, {
        method: "PATCH",
        body: json({ name: "Renamed" }),
      }),
      params({ id })
    )
    expect(patched.status).toBe(200)
    expect((await patched.json()).data).toMatchObject({
      name: "Renamed",
      apiKeyMasked: "••••LAST",
    })

    const got = await connectionRoute.GET(
      req(`/api/ai/connections/${id}`),
      params({ id })
    )
    const text = await got.text()
    expect(text).not.toContain(API_KEY)

    // Encrypted at rest in the JSON data file.
    const file = await readFile(
      path.join(dataDir, "ai-connections.json"),
      "utf8"
    )
    expect(file).toContain("Renamed")
    expect(file).not.toContain(API_KEY)

    const deleted = await connectionRoute.DELETE(
      req(`/api/ai/connections/${id}`, { method: "DELETE" }),
      params({ id })
    )
    expect(deleted.status).toBe(204)
    const missing = await connectionRoute.GET(
      req(`/api/ai/connections/${id}`),
      params({ id })
    )
    expect(missing.status).toBe(404)
  })

  it("tests a connection against the provider", async () => {
    const { data } = await (await createConnection()).json()
    const ok = await testRoute.POST(
      req(`/api/ai/connections/${data.id}/test`, { method: "POST" }),
      params({ id: data.id })
    )
    expect(ok.status).toBe(200)
    expect((await ok.json()).data).toMatchObject({
      ok: true,
      models: expect.arrayContaining(["openai/gpt-4o-mini"]),
    })
    expect(provider.requests.at(-1)?.headers.authorization).toBe(
      `Bearer ${API_KEY}`
    )

    provider.respond = () => ({
      status: 403,
      body: { error: { message: "Key disabled" } },
    })
    const failed = await testRoute.POST(
      req(`/api/ai/connections/${data.id}/test`, { method: "POST" }),
      params({ id: data.id })
    )
    expect((await failed.json()).data).toMatchObject({
      ok: false,
      error: { kind: "http", status: 403, message: "Key disabled" },
    })
  })

  it("requires the admin role", async () => {
    const res = await createConnection({}, OPERATOR)
    expect(res.status).toBe(403)
    const list = await connectionsRoute.GET(
      req("/api/ai/connections", { key: OPERATOR })
    )
    expect(list.status).toBe(403)
  })

  it("validates input and needs the encryption secret", async () => {
    const bad = await createConnection({ baseUrl: "file:///etc/passwd" })
    expect(bad.status).toBe(400)

    vi.stubEnv("MCPOCKET_ENCRYPTION_KEY", "")
    const res = await createConnection()
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.error.message).toContain("MCPOCKET_ENCRYPTION_KEY")
  })
})
