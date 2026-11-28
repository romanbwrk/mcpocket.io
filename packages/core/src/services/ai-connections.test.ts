import { randomBytes } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  startMockProvider,
  type MockProvider,
} from "../ai/testing/mock-provider"
import { ConflictError, ForbiddenError } from "../domain/errors"
import type { Storage } from "../storage"
import { createJsonStorage } from "../storage/json/json-storage"
import {
  connectMongo,
  createMongoStorage,
} from "../storage/mongo/mongo-storage"
import { createSqliteStorage } from "../storage/sqlite/sqlite-storage"

import { AI_CONNECTION_DEPENDENTS, resolveAiConnection } from "./ai-connections"
import { createServiceContext, createServices } from "./index"

/**
 * AI provider connections (ai-endpoints/02) on every storage driver.
 * MongoDB runs when `MONGODB_TEST_URI` is set. Provider calls go to a local
 * mock server.
 */
const MONGO_URI = process.env.MONGODB_TEST_URI?.trim()
const SECRET = randomBytes(32).toString("base64")
const API_KEY = "sk-or-v1-abcdefghijklmnop-WXYZ"

type Driver = {
  name: string
  skip?: boolean
  open(): Promise<{ storage: Storage; dispose(): Promise<void> }>
}

const tempDirDriver = (
  name: string,
  make: (dir: string) => Promise<Storage>
): Driver => ({
  name,
  async open() {
    const dir = await mkdtemp(path.join(tmpdir(), "mcpocket-ai-conn-"))
    const storage = await make(dir)
    return {
      storage,
      dispose: async () => {
        await storage.close()
        await rm(dir, { recursive: true, force: true })
      },
    }
  },
})

const drivers: Driver[] = [
  tempDirDriver("json", (dir) => createJsonStorage({ dataDir: dir })),
  tempDirDriver("sqlite", (dir) =>
    createSqliteStorage({ file: path.join(dir, "test.db") })
  ),
  {
    name: "mongo",
    skip: !MONGO_URI,
    async open() {
      const dbName = `mcpocket_test_${randomBytes(6).toString("hex")}`
      const storage = await createMongoStorage({
        uri: MONGO_URI!,
        dbName,
        workspace: "default",
      })
      return {
        storage,
        dispose: async () => {
          await storage.close()
          const client = await connectMongo(MONGO_URI!)
          try {
            await client.db(dbName).dropDatabase()
          } finally {
            await client.close()
          }
        },
      }
    },
  },
]

for (const driver of drivers) {
  describe.skipIf(driver.skip)(
    `AI connections on ${driver.name}`,
    { timeout: 30_000 },
    () => {
      let storage: Storage
      let dispose: () => Promise<void>
      let provider: MockProvider
      let admin: ReturnType<typeof createServices>
      const operator = () =>
        createServices(createServiceContext(storage), {
          kind: "api_key",
          id: "ops",
          access: {
            role: "operator",
            scope: { folderIds: [], tubeIds: [], endpointIds: [] },
          },
        })

      beforeEach(async () => {
        vi.stubEnv("MCPOCKET_ENCRYPTION_KEY", SECRET)
        ;({ storage, dispose } = await driver.open())
        provider = await startMockProvider()
        admin = createServices(createServiceContext(storage), {
          kind: "user",
          id: "admin",
        })
      })
      afterEach(async () => {
        vi.unstubAllEnvs()
        await provider.close()
        await dispose()
      })

      const create = (input: Record<string, unknown> = {}) =>
        admin.aiConnections.create({
          name: "OpenRouter",
          baseUrl: `${provider.baseUrl}/`,
          apiKey: API_KEY,
          headers: { "HTTP-Referer": "https://mcpocket.test" },
          ...input,
        })

      it("creates, lists, gets, updates and deletes; the key is encrypted and masked", async () => {
        const created = await create()
        expect(created).toMatchObject({
          name: "OpenRouter",
          adapter: "openai-compatible",
          baseUrl: provider.baseUrl, // trailing slash trimmed
          hasApiKey: true,
          apiKeyMasked: "••••WXYZ",
          headers: { "HTTP-Referer": "https://mcpocket.test" },
          createdBy: "user:admin",
        })
        expect(JSON.stringify(created)).not.toContain(API_KEY)

        const stored = await storage.aiConnections.get(created.id)
        expect(stored?.apiKeyEncrypted).toMatch(/^v1\./)
        expect(JSON.stringify(stored)).not.toContain("abcdefghijklmnop")

        expect(await admin.aiConnections.list()).toEqual([created])
        expect(await admin.aiConnections.get(created.id)).toEqual(created)

        // Update without a key keeps the stored one.
        const renamed = await admin.aiConnections.update(created.id, {
          name: "OR",
          headers: { "X-Title": "MCPocket" },
        })
        expect(renamed).toMatchObject({
          name: "OR",
          apiKeyMasked: "••••WXYZ",
          headers: { "X-Title": "MCPocket" },
        })
        expect(
          (await storage.aiConnections.get(created.id))?.apiKeyEncrypted
        ).toBe(stored?.apiKeyEncrypted)
        expect(
          (await resolveAiConnection(storage, created.id)).target.apiKey
        ).toBe(API_KEY)

        // New key replaces it; null removes it.
        const rotated = await admin.aiConnections.update(created.id, {
          apiKey: "sk-new-key-9876",
        })
        expect(rotated.apiKeyMasked).toBe("••••9876")
        expect((await resolveAiConnection(storage, created.id)).target).toEqual(
          {
            baseUrl: provider.baseUrl,
            apiKey: "sk-new-key-9876",
            headers: { "X-Title": "MCPocket" },
          }
        )
        const keyless = await admin.aiConnections.update(created.id, {
          apiKey: null,
        })
        expect(keyless).toMatchObject({ hasApiKey: false, apiKeyMasked: null })

        const audit = await storage.audit.list({
          targetType: "ai_connection",
          targetId: created.id,
        })
        expect(audit.map((a) => a.action)).toEqual([
          "ai_connection.updated",
          "ai_connection.updated",
          "ai_connection.updated",
          "ai_connection.created",
        ])
        expect(JSON.stringify(audit)).not.toContain("abcdefghijklmnop")

        await admin.aiConnections.delete(created.id)
        expect(await admin.aiConnections.list()).toEqual([])
        await expect(admin.aiConnections.get(created.id)).rejects.toMatchObject(
          { code: "not_found" }
        )
      })

      it("is admin only", async () => {
        const created = await create()
        await expect(operator().aiConnections.list()).rejects.toBeInstanceOf(
          ForbiddenError
        )
        await expect(
          operator().aiConnections.create({ name: "x", baseUrl: "http://x" })
        ).rejects.toBeInstanceOf(ForbiddenError)
        await expect(
          operator().aiConnections.test(created.id)
        ).rejects.toBeInstanceOf(ForbiddenError)
      })

      it("validates base URL, headers and unique names", async () => {
        await expect(create({ baseUrl: "ftp://x" })).rejects.toMatchObject({
          name: "ZodError",
        })
        await expect(
          create({ headers: { Authorization: "Bearer x" } })
        ).rejects.toMatchObject({ name: "ZodError" })
        await expect(
          create({ headers: { "X-Bad": "a\r\nInjected: 1" } })
        ).rejects.toMatchObject({ name: "ZodError" })
        await expect(create({ adapter: "anthropic" })).rejects.toMatchObject({
          name: "ZodError",
        })
        const ok = await create({ apiKey: undefined })
        expect(ok.hasApiKey).toBe(false)
        await expect(create({ name: "openrouter" })).rejects.toBeInstanceOf(
          ConflictError
        )
      })

      it("refuses to create without the encryption secret", async () => {
        vi.stubEnv("MCPOCKET_ENCRYPTION_KEY", "")
        await expect(create()).rejects.toMatchObject({
          code: "conflict",
          message: expect.stringContaining("MCPOCKET_ENCRYPTION_KEY"),
          details: { reason: "encryption_key_missing" },
        })
        await expect(create({ apiKey: null })).rejects.toBeInstanceOf(
          ConflictError
        )
        expect(await storage.aiConnections.count()).toBe(0)
      })

      it("tests the connection against the provider's /models", async () => {
        const created = await create()
        const ok = await admin.aiConnections.test(created.id)
        expect(ok).toMatchObject({
          ok: true,
          models: ["openai/gpt-4o-mini", "meta-llama/llama-3.1-8b-instruct"],
        })
        expect(provider.requests.at(-1)?.headers).toMatchObject({
          authorization: `Bearer ${API_KEY}`,
          "http-referer": "https://mcpocket.test",
        })

        provider.respond = () => ({
          status: 401,
          body: { error: { message: "Invalid API key" } },
        })
        expect(await admin.aiConnections.test(created.id)).toMatchObject({
          ok: false,
          error: { kind: "http", status: 401, message: "Invalid API key" },
        })

        // A changed server secret cannot decrypt the stored key.
        vi.stubEnv("MCPOCKET_ENCRYPTION_KEY", "a-completely-different-secret")
        const broken = await admin.aiConnections.test(created.id)
        expect(broken).toMatchObject({
          ok: false,
          error: {
            kind: "configuration",
            message: expect.stringContaining("cannot be decrypted"),
          },
        })
      })

      it("lists a connection's models for endpoint editors", async () => {
        const created = await create()
        const readonly = createServices(createServiceContext(storage), {
          kind: "api_key",
          id: "ro",
          access: {
            role: "readonly",
            scope: { folderIds: [], tubeIds: [], endpointIds: [] },
          },
        })
        // structure:manage is enough (operators edit endpoints).
        const listed = await operator().aiConnections.models(created.id)
        expect(listed).toMatchObject({ supported: true })
        expect(listed.supported && listed.models.map((m) => m.id)).toEqual([
          "meta-llama/llama-3.1-8b-instruct",
          "openai/gpt-4o-mini",
        ])
        await expect(
          readonly.aiConnections.models(created.id)
        ).rejects.toBeInstanceOf(ForbiddenError)

        // No usable /models: not supported, the editor falls back to text.
        provider.respond = () => ({ status: 404, body: { error: "nope" } })
        expect(await admin.aiConnections.models(created.id)).toMatchObject({
          supported: false,
        })
        await expect(
          admin.aiConnections.models("00000000-0000-4000-8000-000000000000")
        ).rejects.toMatchObject({ code: "not_found" })
      })

      it("refuses to delete a connection that is still used", async () => {
        const created = await create()
        const dependent = {
          label: "endpoint",
          count: async (_: unknown, id: string) => (id === created.id ? 2 : 0),
        }
        AI_CONNECTION_DEPENDENTS.push(dependent)
        try {
          await expect(
            admin.aiConnections.delete(created.id)
          ).rejects.toMatchObject({
            code: "conflict",
            message: expect.stringContaining("used by 2 endpoints"),
            details: { dependents: { endpoint: 2 } },
          })
          expect(await storage.aiConnections.count()).toBe(1)
        } finally {
          AI_CONNECTION_DEPENDENTS.splice(
            AI_CONNECTION_DEPENDENTS.indexOf(dependent),
            1
          )
        }
        await admin.aiConnections.delete(created.id)
        expect(await storage.aiConnections.count()).toBe(0)
      })
    }
  )
}
