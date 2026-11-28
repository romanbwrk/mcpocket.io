import { randomBytes, randomUUID } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  mockChatCompletion,
  startMockProvider,
  type MockProvider,
} from "../ai/testing/mock-provider"
import { makeScope, type AccessScope, type Role } from "../domain/access"
import type { AiConnection, AiExecution } from "../domain/schemas"
import type { Storage } from "../storage"
import { createJsonStorage } from "../storage/json/json-storage"
import {
  connectMongo,
  createMongoStorage,
} from "../storage/mongo/mongo-storage"
import { createSqliteStorage } from "../storage/sqlite/sqlite-storage"

import { buildSystemPrompt } from "../domain/ai-endpoint-format"

import { executionCost, providerExtraBody } from "./ai-executions"
import { createServiceContext, createServices } from "./index"

/**
 * Executing AI endpoints (ai-endpoints/04) against a mock provider, on
 * every storage driver. MongoDB runs when `MONGODB_TEST_URI` is set.
 */
const MONGO_URI = process.env.MONGODB_TEST_URI?.trim()
const SECRET = "execution-test-encryption-secret"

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
    const dir = await mkdtemp(path.join(tmpdir(), "mcpocket-ai-exec-"))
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

describe("executionCost", () => {
  const usage = (cost: number | null) => ({
    promptTokens: 1000,
    completionTokens: 500,
    totalTokens: 1500,
    cost,
  })
  const pricing = { inputPerMillion: 0.15, outputPerMillion: 0.6 }

  it("prefers the provider-reported cost", () => {
    expect(executionCost(usage(0.0042), pricing)).toEqual({
      cost: 0.0042,
      costSource: "provider",
    })
  })
  it("else estimates from the endpoint's pricing", () => {
    expect(executionCost(usage(null), pricing)).toEqual({
      cost: 0.00045,
      costSource: "pricing",
    })
  })
  it("else leaves it empty", () => {
    expect(executionCost(usage(null), undefined)).toEqual({
      cost: null,
      costSource: null,
    })
    expect(executionCost(null, pricing)).toEqual({
      cost: null,
      costSource: null,
    })
  })
})

describe("providerExtraBody", () => {
  const conn = (baseUrl: string) => ({ baseUrl }) as AiConnection
  it("asks OpenRouter for the cost", () => {
    expect(providerExtraBody(conn("https://openrouter.ai/api/v1"))).toEqual({
      usage: { include: true },
    })
    expect(providerExtraBody(conn("https://api.openai.com/v1"))).toBe(undefined)
  })
})

for (const driver of drivers) {
  describe.skipIf(driver.skip)(
    `AI endpoint execution on ${driver.name}`,
    { timeout: 30_000 },
    () => {
      let storage: Storage
      let dispose: () => Promise<void>
      let provider: MockProvider
      let admin: ReturnType<typeof createServices>
      let connectionId: string
      const as = (role: Role, scope: AccessScope | null = null) =>
        createServices(createServiceContext(storage), {
          kind: "api_key",
          id: role,
          access: { role, scope },
        })

      beforeEach(async () => {
        vi.stubEnv("MCPOCKET_ENCRYPTION_KEY", SECRET)
        ;({ storage, dispose } = await driver.open())
        provider = await startMockProvider()
        admin = createServices(createServiceContext(storage), {
          kind: "user",
          id: "admin",
        })
        connectionId = (
          await admin.aiConnections.create({
            name: "Mock",
            baseUrl: provider.baseUrl,
            apiKey: "sk-test-1234",
          })
        ).id
      })
      afterEach(async () => {
        vi.unstubAllEnvs()
        await provider.close()
        await dispose()
      })

      const endpoint = (input: Record<string, unknown> = {}) =>
        admin.aiEndpoints.create({
          name: "Summarize",
          systemPrompt: "Summarize the text.",
          connectionId,
          model: "openai/gpt-4o-mini",
          ...input,
        })
      const chatRequests = () =>
        provider.requests.filter((r) => r.path === "/chat/completions")

      it("executes a text endpoint and records the execution", async () => {
        const ep = await endpoint({
          params: { temperature: 0.2, maxTokens: 100 },
        })
        provider.respond = () => ({
          body: mockChatCompletion("A short summary", {
            prompt_tokens: 12,
            completion_tokens: 4,
            total_tokens: 16,
            cost: 0.0001,
          }),
        })
        const out = await admin.aiExecutions.execute(ep.slug, {
          input: { text: "Long text" },
        })
        expect(out).toMatchObject({
          endpointId: ep.id,
          status: "succeeded",
          result: "A short summary",
          model: "openai/gpt-4o-mini",
          finishReason: "stop",
          usage: { promptTokens: 12, completionTokens: 4, totalTokens: 16 },
          cost: 0.0001,
          costSource: "provider",
        })
        expect(out.durationMs).toBeGreaterThanOrEqual(0)

        const [request] = chatRequests()
        expect(request.headers.authorization).toBe("Bearer sk-test-1234")
        expect(request.body).toMatchObject({
          model: "openai/gpt-4o-mini",
          temperature: 0.2,
          max_tokens: 100,
          messages: [
            { role: "system", content: buildSystemPrompt(ep) },
            { role: "user", content: JSON.stringify({ text: "Long text" }) },
          ],
        })
        expect(request.body).not.toHaveProperty("response_format")

        const stored = await storage.aiExecutions.get(out.executionId)
        expect(stored).toMatchObject({
          endpointId: ep.id,
          endpointSlug: ep.slug,
          actor: "user:admin",
          status: "succeeded",
          input: { text: "Long text" },
          systemPrompt: buildSystemPrompt(ep),
          connectionId,
          connectionName: "Mock",
          adapter: "openai-compatible",
          model: "openai/gpt-4o-mini",
          responseModel: "openai/gpt-4o-mini",
          params: { temperature: 0.2, maxTokens: 100 },
          structured: false,
          result: "A short summary",
          cost: 0.0001,
          costSource: "provider",
          error: null,
        })
        expect(stored!.rawResponse).toMatchObject({ id: "chatcmpl-mock" })
        // A plain-string input is sent as-is.
        await admin.aiExecutions.execute(ep.id, { input: "plain text" })
        expect(chatRequests()[1].body).toMatchObject({
          messages: [
            { role: "system" },
            { role: "user", content: "plain text" },
          ],
        })
        expect(await storage.aiExecutions.count({ endpointId: ep.id })).toBe(2)
      })

      it("requests structured output and validates it", async () => {
        const outputSchema = {
          type: "object",
          properties: { summary: { type: "string" } },
          required: ["summary"],
        }
        const ep = await endpoint({
          outputSchema,
          pricing: { inputPerMillion: 1, outputPerMillion: 2 },
        })
        provider.respond = () => ({
          body: mockChatCompletion(JSON.stringify({ summary: "ok" })),
        })
        const out = await admin.aiExecutions.execute(ep.id, { input: {} })
        expect(out.result).toEqual({ summary: "ok" })
        // No provider cost → estimated from pricing: (10 × 1 + 5 × 2) / 1M.
        expect(out).toMatchObject({ cost: 0.00002, costSource: "pricing" })
        expect(chatRequests()[0].body).toMatchObject({
          response_format: {
            type: "json_schema",
            json_schema: { name: ep.slug, schema: outputSchema, strict: false },
          },
        })
        expect(await storage.aiExecutions.get(out.executionId)).toMatchObject({
          structured: true,
          result: { summary: "ok" },
        })

        // Output that does not match the schema → 502, recorded as failed.
        provider.respond = () => ({
          body: mockChatCompletion(JSON.stringify({ other: 1 })),
        })
        const mismatch = await admin.aiExecutions
          .execute(ep.id, { input: {} })
          .catch((e: unknown) => e)
        expect(mismatch).toMatchObject({
          code: "provider_error",
          details: {
            kind: "invalid_output",
            issues: [expect.objectContaining({ keyword: "required" })],
          },
        })
        const failedId = (mismatch as { details: { executionId: string } })
          .details.executionId
        const failed = await storage.aiExecutions.get(failedId)
        expect(failed).toMatchObject({
          status: "failed",
          error: { kind: "invalid_output" },
          usage: { promptTokens: 10 },
          cost: 0.00002,
        })
        expect(failed?.result).toBeUndefined()

        // Output that is not JSON at all.
        provider.respond = () => ({ body: mockChatCompletion("not json") })
        await expect(
          admin.aiExecutions.execute(ep.id, {})
        ).rejects.toMatchObject({
          code: "provider_error",
          message: "The output is not valid JSON",
        })
        expect(await storage.aiExecutions.count({ status: "failed" })).toBe(2)
      })

      it("takes text input and returns trimmed text output", async () => {
        const ep = await endpoint({ inputFormat: "text", outputFormat: "text" })
        expect(ep).toMatchObject({ inputFormat: "text", outputFormat: "text" })
        provider.respond = () => ({
          body: mockChatCompletion("\n  Short summary.  \n"),
        })
        const out = await admin.aiExecutions.execute(ep.slug, {
          input: "A long text\nwith lines",
        })
        expect(out.result).toBe("Short summary.")
        const [request] = chatRequests()
        expect(request.body).toMatchObject({
          messages: [
            { role: "system", content: buildSystemPrompt(ep) },
            { role: "user", content: "A long text\nwith lines" },
          ],
        })
        expect(request.body).not.toHaveProperty("response_format")
        expect(await storage.aiExecutions.get(out.executionId)).toMatchObject({
          structured: false,
          result: "Short summary.",
        })

        // Text input must be a string: 400, recorded, no provider call.
        for (const input of [{ text: "x" }, 42, ["a"], null]) {
          const error = await admin.aiExecutions
            .execute(ep.id, { input })
            .catch((e: unknown) => e)
          expect(error).toMatchObject({
            code: "validation_error",
            details: {
              executionId: expect.any(String),
              issues: [expect.objectContaining({ path: "input" })],
            },
          })
        }
        // The default `{}` is not a string either.
        await expect(
          admin.aiExecutions.execute(ep.id, {})
        ).rejects.toMatchObject({ code: "validation_error" })
        expect(chatRequests()).toHaveLength(1)
        const failed = await storage.aiExecutions.list({ status: "failed" })
        expect(failed).toHaveLength(5)
        expect(failed[0]).toMatchObject({
          error: { kind: "invalid_input" },
          usage: null,
        })
      })

      it("requests a JSON object without a schema and strips a code fence", async () => {
        const ep = await endpoint({ outputFormat: "json" })
        expect(ep).toMatchObject({ inputFormat: "json", outputFormat: "json" })
        provider.respond = () => ({
          body: mockChatCompletion('```json\n{ "summary": "ok" }\n```'),
        })
        const out = await admin.aiExecutions.execute(ep.id, {
          input: { text: "x" },
        })
        expect(out.result).toEqual({ summary: "ok" })
        expect(chatRequests()[0].body).toMatchObject({
          response_format: { type: "json_object" },
        })
        expect(await storage.aiExecutions.get(out.executionId)).toMatchObject({
          structured: true,
          systemPrompt: expect.stringContaining(
            "Respond with a single valid JSON value only"
          ),
        })

        // Plain JSON (any value) is fine too; prose is not.
        provider.respond = () => ({ body: mockChatCompletion("[1, 2]") })
        expect(
          (await admin.aiExecutions.execute(ep.id, { input: {} })).result
        ).toEqual([1, 2])
        provider.respond = () => ({
          body: mockChatCompletion("Sure! Here it is: {}"),
        })
        await expect(
          admin.aiExecutions.execute(ep.id, { input: {} })
        ).rejects.toMatchObject({
          code: "provider_error",
          details: { kind: "invalid_output" },
        })
      })

      it("rejects input not matching the input schema without calling the provider", async () => {
        const ep = await endpoint({
          inputSchema: {
            type: "object",
            properties: { text: { type: "string" } },
            required: ["text"],
          },
        })
        const error = await admin.aiExecutions
          .execute(ep.id, { input: { text: 5 } })
          .catch((e: unknown) => e)
        expect(error).toMatchObject({
          code: "validation_error",
          details: {
            executionId: expect.any(String),
            issues: [expect.objectContaining({ path: "input/text" })],
          },
        })
        expect(chatRequests()).toHaveLength(0)
        const [failed] = await storage.aiExecutions.list()
        expect(failed).toMatchObject({
          id: (error as { details: { executionId: string } }).details
            .executionId,
          status: "failed",
          input: { text: 5 },
          error: { kind: "invalid_input" },
          usage: null,
          cost: null,
        })
        // Unknown body fields are a plain 400 (nothing recorded).
        await expect(
          admin.aiExecutions.execute(ep.id, { text: "x" })
        ).rejects.toMatchObject({ name: "ZodError" })
        expect(await storage.aiExecutions.count()).toBe(1)
      })

      it("records provider errors and timeouts", async () => {
        const ep = await endpoint()
        provider.respond = () => ({
          status: 429,
          body: { error: { message: "Rate limit exceeded upstream" } },
        })
        const error = await admin.aiExecutions
          .execute(ep.id, { input: { a: 1 } })
          .catch((e: unknown) => e)
        expect(error).toMatchObject({
          code: "provider_error",
          message: "Rate limit exceeded upstream",
          details: { kind: "http", status: 429 },
        })
        expect(
          await storage.aiExecutions.get(
            (error as { details: { executionId: string } }).details.executionId
          )
        ).toMatchObject({
          status: "failed",
          error: { kind: "http", status: 429 },
          rawResponse: { error: { message: "Rate limit exceeded upstream" } },
        })

        provider.respond = () => ({
          body: mockChatCompletion("late"),
          delayMs: 500,
        })
        await expect(
          admin.aiExecutions.execute(ep.id, {}, { timeoutMs: 50 })
        ).rejects.toMatchObject({
          code: "provider_timeout",
          details: { kind: "timeout" },
        })
        expect(
          (await storage.aiExecutions.list({ status: "failed" })).map(
            (x) => x.error?.kind
          )
        ).toEqual(["timeout", "http"])
      })

      it("needs endpoints:execute and the endpoint in scope", async () => {
        const a = await admin.folders.create({ name: "A" })
        const inA = await endpoint({ folderId: a.id, name: "in A" })
        const root = await endpoint({ name: "root" })

        for (const role of ["operator", "agent"] as const) {
          const out = await as(role).aiExecutions.execute(inA.id, {})
          expect((await storage.aiExecutions.get(out.executionId))?.actor).toBe(
            `api_key:${role}`
          )
        }
        await expect(
          as("readonly").aiExecutions.execute(inA.id, {})
        ).rejects.toMatchObject({
          code: "forbidden",
          details: { capability: "endpoints:execute" },
        })

        const scoped = as("agent", makeScope({ folderIds: [a.id] }))
        await scoped.aiExecutions.execute(inA.slug, {})
        await expect(
          scoped.aiExecutions.execute(root.id, {})
        ).rejects.toMatchObject({ code: "not_found" })
        const single = as("agent", makeScope({ endpointIds: [root.id] }))
        await single.aiExecutions.execute(root.slug, {})
        await expect(
          single.aiExecutions.execute(inA.id, {})
        ).rejects.toMatchObject({ code: "not_found" })
        expect(await storage.aiExecutions.count()).toBe(4)
      })

      /** Stores an execution of `ep` directly (fixed time / caller / status). */
      const seedExecution = (
        ep: { id: string; slug: string },
        fields: Partial<AiExecution> = {}
      ) =>
        storage.aiExecutions.create({
          id: randomUUID(),
          endpointId: ep.id,
          endpointSlug: ep.slug,
          actor: "user:admin",
          status: "succeeded",
          input: { text: "hello" },
          systemPrompt: "Summarize the text.",
          connectionId,
          connectionName: "Mock",
          adapter: "openai-compatible",
          model: "openai/gpt-4o-mini",
          responseModel: "openai/gpt-4o-mini",
          structured: false,
          rawResponse: { id: "raw" },
          result: "ok",
          finishReason: "stop",
          usage: null,
          cost: null,
          costSource: null,
          durationMs: 5,
          error: null,
          createdAt: "2026-11-01T10:00:00.000Z",
          completedAt: "2026-11-01T10:00:01.000Z",
          ...fields,
        })

      it("lists, filters, searches and gets executions (history)", async () => {
        const a = await endpoint({ name: "A" })
        const b = await endpoint({ name: "B", model: "openai/gpt-4o" })
        const e1 = await seedExecution(a, {
          input: { text: "Invoice from ACME" },
          createdAt: "2026-11-01T10:00:00.000Z",
        })
        const e2 = await seedExecution(a, {
          actor: "api_key:ci",
          status: "failed",
          result: undefined,
          error: { kind: "http", message: "Upstream exploded", status: 500 },
          createdAt: "2026-11-02T10:00:00.000Z",
        })
        const e3 = await seedExecution(b, {
          model: "openai/gpt-4o",
          result: { label: "Spam" },
          createdAt: "2026-11-03T10:00:00.000Z",
        })
        const ids = (r: { data: { id: string }[] }) => r.data.map((x) => x.id)

        const all = await admin.aiExecutions.list()
        expect(ids(all)).toEqual([e3.id, e2.id, e1.id])
        expect(all.page).toEqual({ offset: 0, limit: 100, total: 3 })
        // Summaries leave out the prompt snapshot and the raw response.
        expect(all.data[0]).not.toHaveProperty("systemPrompt")
        expect(all.data[0]).not.toHaveProperty("rawResponse")
        expect(all.data[0]).toMatchObject({ result: { label: "Spam" } })

        const page = await admin.aiExecutions.list({ offset: "1", limit: "1" })
        expect(ids(page)).toEqual([e2.id])
        expect(page.page.total).toBe(3)

        expect(
          ids(await admin.aiExecutions.list({ endpointId: a.slug }))
        ).toEqual([e2.id, e1.id])
        expect(
          ids(
            await admin.aiExecutions.list({ endpointId: `${a.id},${b.slug}` })
          )
        ).toEqual([e3.id, e2.id, e1.id])
        expect(
          ids(await admin.aiExecutions.list({ status: "failed" }))
        ).toEqual([e2.id])
        expect(
          ids(await admin.aiExecutions.list({ actor: "api_key:ci" }))
        ).toEqual([e2.id])
        expect(
          ids(await admin.aiExecutions.list({ model: "openai/gpt-4o" }))
        ).toEqual([e3.id])
        expect(
          ids(
            await admin.aiExecutions.list({
              from: "2026-11-02",
              to: "2026-11-02",
            })
          )
        ).toEqual([e2.id])
        expect(
          ids(
            await admin.aiExecutions.list({
              from: "2026-11-01T12:00:00Z",
              to: "2026-11-03T10:00:00Z",
            })
          )
        ).toEqual([e2.id])
        // Text search: input, result and error message, case-insensitive.
        expect(ids(await admin.aiExecutions.list({ q: "acme" }))).toEqual([
          e1.id,
        ])
        expect(ids(await admin.aiExecutions.list({ q: "SPAM" }))).toEqual([
          e3.id,
        ])
        expect(ids(await admin.aiExecutions.list({ q: "exploded" }))).toEqual([
          e2.id,
        ])
        expect(
          (await admin.aiExecutions.list({ q: "nothing" })).page.total
        ).toBe(0)

        await expect(
          admin.aiExecutions.list({ status: "running" })
        ).rejects.toMatchObject({ name: "ZodError" })
        await expect(
          admin.aiExecutions.list({ endpointId: "missing" })
        ).rejects.toMatchObject({ code: "not_found" })

        // Get: every detail.
        expect(await as("readonly").aiExecutions.get(e1.id)).toMatchObject({
          id: e1.id,
          systemPrompt: "Summarize the text.",
          rawResponse: { id: "raw" },
        })
        await expect(
          admin.aiExecutions.get(randomUUID())
        ).rejects.toMatchObject({ code: "not_found" })
        await expect(admin.aiExecutions.get("nope")).rejects.toMatchObject({
          code: "not_found",
        })
      })

      it("hides executions of out-of-scope endpoints", async () => {
        const f = await admin.folders.create({ name: "F" })
        const inF = await endpoint({ folderId: f.id, name: "in F" })
        const root = await endpoint({ name: "root" })
        const x1 = await seedExecution(inF)
        const x2 = await seedExecution(root)

        const scoped = as("readonly", makeScope({ folderIds: [f.id] }))
        const listed = await scoped.aiExecutions.list()
        expect(listed.data.map((x) => x.id)).toEqual([x1.id])
        expect(listed.page.total).toBe(1)
        expect((await scoped.aiExecutions.get(x1.id)).id).toBe(x1.id)
        await expect(scoped.aiExecutions.get(x2.id)).rejects.toMatchObject({
          code: "not_found",
        })
        await expect(
          scoped.aiExecutions.list({ endpointId: root.id })
        ).rejects.toMatchObject({ code: "not_found" })

        const single = as("readonly", makeScope({ endpointIds: [root.id] }))
        expect(
          (await single.aiExecutions.list()).data.map((x) => x.id)
        ).toEqual([x2.id])
        await expect(single.aiExecutions.get(x1.id)).rejects.toMatchObject({
          code: "not_found",
        })

        // A scope with no endpoints sees nothing.
        const other = await admin.folders.create({ name: "Other" })
        const none = as("readonly", makeScope({ folderIds: [other.id] }))
        expect(await none.aiExecutions.list()).toMatchObject({
          data: [],
          page: { total: 0 },
        })
        // Unrestricted callers still see everything.
        expect((await as("readonly").aiExecutions.list()).page.total).toBe(2)
      })

      it("deletes executions with their endpoint", async () => {
        const a = await admin.folders.create({ name: "A" })
        const ep = await endpoint({ folderId: a.id })
        const other = await endpoint({ name: "other" })
        await admin.aiExecutions.execute(ep.id, {})
        await admin.aiExecutions.execute(other.id, {})
        await admin.aiEndpoints.delete(other.id)
        expect(await storage.aiExecutions.count()).toBe(1)
        await admin.folders.delete(a.id, { recursive: true })
        expect(await storage.aiExecutions.count()).toBe(0)
      })
    }
  )
}
