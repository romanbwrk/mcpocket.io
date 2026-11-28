import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  adminConfigFromEnv,
  createSessionToken,
  SESSION_COOKIE,
} from "@mcpocket/core/auth/session"
import { cookieJar, nextCacheMock, RedirectError } from "@/lib/auth/test-utils"
import type { ActionResult } from "@/lib/dashboard/explorer"
import { getServices } from "@mcpocket/core/services"
import { resetStorageSingleton } from "@mcpocket/core/storage"
import {
  mockChatCompletion,
  startMockProvider,
} from "@mcpocket/core/ai/testing/mock-provider"

import {
  createEndpointAction,
  createFolderAction,
  createTubeAction,
  deleteEndpointAction,
  deleteFolderAction,
  deleteItemAction,
  deleteTubeAction,
  listAiConnectionOptionsAction,
  moveEndpointAction,
  moveFolderAction,
  moveTubeAction,
  reassignItemAction,
  runEndpointAction,
  updateItemAction,
  updateEndpointAction,
  updateFolderAction,
  updateTubeAction,
} from "./actions"

vi.mock("server-only", () => ({}))
vi.mock(
  "next/headers",
  async () => (await import("@/lib/auth/test-utils")).nextHeadersMock
)
vi.mock(
  "next/navigation",
  async () => (await import("@/lib/auth/test-utils")).nextNavigationMock
)
vi.mock(
  "next/cache",
  async () => (await import("@/lib/auth/test-utils")).nextCacheMock
)

let dataDir: string

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), "mcpocket-dash-"))
  vi.stubEnv("DATA_DIR", dataDir)
  vi.stubEnv("STORAGE_DRIVER", "json")
  vi.stubEnv("MCPOCKET_ADMIN_USERNAME", "boss")
  vi.stubEnv("MCPOCKET_ADMIN_PASSWORD", "pw-123456")
  vi.stubEnv("MCPOCKET_SESSION_SECRET", "s".repeat(40))
  await resetStorageSingleton()
  cookieJar.clear()
  nextCacheMock.revalidatePath.mockClear()
})
afterEach(async () => {
  await resetStorageSingleton()
  vi.unstubAllEnvs()
  await rm(dataDir, { recursive: true, force: true })
})

function login() {
  const { token } = createSessionToken(adminConfigFromEnv())
  cookieJar.set(SESSION_COOKIE, { value: token })
}

function ok<T>(result: ActionResult<T>): T {
  if (!result.ok)
    throw new Error(`expected ok, got ${JSON.stringify(result.error)}`)
  return result.data
}

describe("dashboard server actions", () => {
  it("redirect to /login without a valid session and do not write", async () => {
    await expect(createFolderAction({ name: "X" })).rejects.toBeInstanceOf(
      RedirectError
    )
    cookieJar.set(SESSION_COOKIE, { value: "v1.forged.sig" })
    await expect(createFolderAction({ name: "X" })).rejects.toMatchObject({
      url: "/login",
    })
    const services = await getServices({ kind: "system", id: "test" })
    expect((await services.folders.list()).page.total).toBe(0)
    expect(nextCacheMock.revalidatePath).not.toHaveBeenCalled()
  })

  it("create / rename / move folders through the services and revalidate the tree", async () => {
    login()
    const sales = ok(await createFolderAction({ name: "Sales" }))
    const inbound = ok(
      await createFolderAction({ name: "Inbound", parentId: sales.id })
    )
    expect(inbound.parentId).toBe(sales.id)
    expect(nextCacheMock.revalidatePath).toHaveBeenCalledWith(
      "/dashboard",
      "layout"
    )

    const renamed = ok(
      await updateFolderAction(inbound.id, { name: "Leads", description: "d" })
    )
    expect(renamed).toMatchObject({ name: "Leads", description: "d" })

    const moved = ok(await moveFolderAction(inbound.id, null))
    expect(moved.parentId).toBeNull()
  })

  it("return service errors (validation, cycle, non-empty delete) instead of throwing", async () => {
    login()
    const a = ok(await createFolderAction({ name: "A" }))
    const b = ok(await createFolderAction({ name: "B", parentId: a.id }))

    const invalid = await createFolderAction({ name: "   " })
    expect(invalid).toMatchObject({
      ok: false,
      error: { code: "validation_error" },
    })

    const cycle = await moveFolderAction(a.id, b.id)
    expect(cycle).toMatchObject({ ok: false, error: { code: "conflict" } })
    if (!cycle.ok) expect(cycle.error.message).toMatch(/descendants/)

    const notEmpty = await deleteFolderAction(a.id)
    expect(notEmpty).toMatchObject({ ok: false, error: { code: "conflict" } })

    expect(ok(await deleteFolderAction(b.id))).toEqual({ id: b.id })
    const missing = await deleteFolderAction(b.id)
    expect(missing).toMatchObject({ ok: false, error: { code: "not_found" } })
  })

  it("create / move / delete tubes; a tube with items cannot be deleted", async () => {
    login()
    const a = ok(await createFolderAction({ name: "A" }))
    const b = ok(await createFolderAction({ name: "B" }))
    const tube = ok(
      await createTubeAction({ folderId: a.id, name: "Leads", enabled: false })
    )
    expect(tube).toMatchObject({ folderId: a.id, enabled: false })

    expect(ok(await moveTubeAction(tube.id, b.id)).folderId).toBe(b.id)
    expect(await moveTubeAction(tube.id, "not-an-id")).toMatchObject({
      ok: false,
      error: { code: "validation_error" },
    })

    const t2 = ok(await createTubeAction({ folderId: b.id, name: "Orders" }))
    const services = await getServices({ kind: "system", id: "test" })
    await services.items.push(t2.id, { payload: { n: 1 } })
    expect(await deleteTubeAction(t2.id)).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    })
    expect(ok(await deleteTubeAction(tube.id))).toEqual({ id: tube.id })
  })

  it("edit tube settings (tube view): name, description, enabled, schema", async () => {
    login()
    const folder = ok(await createFolderAction({ name: "A" }))
    const tube = ok(
      await createTubeAction({
        folderId: folder.id,
        name: "Leads",
        description: "old",
      })
    )
    const schema = { type: "object", required: ["email"] }
    const updated = ok(
      await updateTubeAction(tube.id, {
        name: "Hot leads",
        description: null,
        enabled: false,
        schemaDefinition: schema,
      })
    )
    expect(updated).toMatchObject({
      name: "Hot leads",
      enabled: false,
      schemaDefinition: schema,
    })
    expect(updated.description).toBeUndefined()

    // invalid JSON Schema → validation error with details, nothing written
    const invalid = await updateTubeAction(tube.id, {
      schemaDefinition: { type: "nope" },
    })
    expect(invalid).toMatchObject({
      ok: false,
      error: { code: "validation_error" },
    })
    if (!invalid.ok) expect(invalid.error.details).toBeTruthy()

    // the schema is enforced on push; null clears it
    const services = await getServices({ kind: "system", id: "test" })
    await expect(
      services.items.push(tube.id, { payload: { n: 1 } })
    ).rejects.toMatchObject({ code: "conflict" }) // disabled
    ok(await updateTubeAction(tube.id, { enabled: true }))
    await expect(
      services.items.push(tube.id, { payload: { n: 1 } })
    ).rejects.toMatchObject({ code: "validation_error" })
    const cleared = ok(
      await updateTubeAction(tube.id, { schemaDefinition: null })
    )
    expect(cleared.schemaDefinition).toBeUndefined()
    await expect(
      services.items.push(tube.id, { payload: { n: 1 } })
    ).resolves.toMatchObject({ created: true })
  })
  it("item inspector: edit payload, change status, reassign, delete — all audited as the user", async () => {
    login()
    const folder = ok(await createFolderAction({ name: "A" }))
    const tube = ok(
      await createTubeAction({
        folderId: folder.id,
        name: "T",
        schemaDefinition: { type: "object", required: ["email"] },
      })
    )
    const services = await getServices({ kind: "system", id: "test" })
    const { item } = await services.items.push(tube.id, {
      payload: { email: "a@b.c" },
    })

    const bad = await updateItemAction(item.id, { payload: { name: "x" } })
    expect(bad).toMatchObject({
      ok: false,
      error: { code: "validation_error" },
    })
    ok(await updateItemAction(item.id, { payload: { email: "x@y.z" } }))
    expect(
      await updateItemAction(item.id, { status: "processing" })
    ).toMatchObject({ ok: false, error: { code: "validation_error" } })
    ok(await updateItemAction(item.id, { status: "cancelled" }))
    ok(await reassignItemAction(item.id, "bot-3"))
    const deleted = ok(await deleteItemAction(item.id))
    expect(deleted.deletedAt).toBeTruthy()
    expect(await deleteItemAction(item.id)).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    })
    expect(nextCacheMock.revalidatePath).toHaveBeenCalled()

    const history = await services.items.history(item.id)
    expect(history.data.map((e) => [e.action, e.actor])).toEqual([
      ["deleted", "user:boss"],
      ["reassigned", "user:boss"],
      ["status_changed", "user:boss"],
      ["updated", "user:boss"],
      ["created", "system:test"],
    ])
  })

  it("AI endpoints: create, configure (schema errors per field), move, delete, recursive folder delete", async () => {
    vi.stubEnv("MCPOCKET_ENCRYPTION_KEY", "dashboard-test-encryption-secret")
    login()
    const system = await getServices({ kind: "system", id: "test" })
    expect(ok(await listAiConnectionOptionsAction())).toEqual([])
    const connection = await system.aiConnections.create({
      name: "Local",
      baseUrl: "http://localhost:11434/v1",
    })
    expect(ok(await listAiConnectionOptionsAction())).toEqual([
      { id: connection.id, name: "Local", adapter: "openai-compatible" },
    ])

    const folder = ok(await createFolderAction({ name: "AI" }))
    const endpoint = ok(
      await createEndpointAction({
        folderId: folder.id,
        name: "Summarize ticket",
        connectionId: connection.id,
        model: "llama3",
      })
    )
    expect(endpoint).toMatchObject({
      slug: "summarize-ticket",
      folderId: folder.id,
    })
    expect(nextCacheMock.revalidatePath).toHaveBeenCalledWith(
      "/dashboard",
      "layout"
    )

    const updated = ok(
      await updateEndpointAction(endpoint.id, {
        systemPrompt: "Summarize.",
        params: { temperature: 0.3 },
        inputSchema: { type: "object", required: ["text"] },
        pricing: { inputPerMillion: 1, outputPerMillion: 2 },
      })
    )
    expect(updated).toMatchObject({
      systemPrompt: "Summarize.",
      params: { temperature: 0.3 },
      pricing: { inputPerMillion: 1, outputPerMillion: 2 },
    })

    const textFormats = ok(
      await updateEndpointAction(endpoint.id, {
        inputFormat: "text",
        inputSchema: null,
        outputFormat: "text",
      })
    )
    expect(textFormats).toMatchObject({
      inputFormat: "text",
      outputFormat: "text",
    })
    expect(textFormats).not.toHaveProperty("inputSchema")
    const schemaOnText = await updateEndpointAction(endpoint.id, {
      outputFormat: "text",
      outputSchema: { type: "object" },
    })
    expect(schemaOnText).toMatchObject({
      ok: false,
      error: {
        code: "validation_error",
        details: [expect.objectContaining({ path: "outputSchema" })],
      },
    })

    const invalid = await updateEndpointAction(endpoint.id, {
      outputSchema: { type: "not-a-type" },
    })
    expect(invalid).toMatchObject({
      ok: false,
      error: { code: "validation_error" },
    })
    if (!invalid.ok) {
      expect(invalid.error.details).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: expect.stringMatching(/^outputSchema/),
          }),
        ])
      )
    }
    const unknownConnection = await updateEndpointAction(endpoint.id, {
      connectionId: "00000000-0000-4000-8000-000000000000",
    })
    expect(unknownConnection).toMatchObject({
      ok: false,
      error: { code: "validation_error" },
    })

    const moved = ok(await moveEndpointAction(endpoint.id, null))
    expect(moved.folderId).toBeNull()
    ok(await moveEndpointAction(endpoint.id, folder.id))

    // The folder is not empty because of the endpoint, until deleted recursively.
    const notEmpty = await deleteFolderAction(folder.id)
    expect(notEmpty).toMatchObject({
      ok: false,
      error: { code: "conflict", details: { endpoints: 1 } },
    })
    ok(await deleteFolderAction(folder.id, { recursive: true }))
    expect((await system.aiEndpoints.list()).page.total).toBe(0)

    const other = ok(
      await createEndpointAction({
        name: "Other",
        connectionId: connection.id,
        model: "llama3",
      })
    )
    expect(ok(await deleteEndpointAction(other.id))).toEqual({ id: other.id })
    expect(await deleteEndpointAction(other.id)).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    })
  })
  it("playground: runs the saved endpoint and records every run", async () => {
    vi.stubEnv("MCPOCKET_ENCRYPTION_KEY", "dashboard-test-encryption-secret")
    login()
    const provider = await startMockProvider()
    try {
      const system = await getServices({ kind: "system", id: "test" })
      const connection = await system.aiConnections.create({
        name: "Mock",
        baseUrl: provider.baseUrl,
        apiKey: "sk-test",
      })
      const endpoint = ok(
        await createEndpointAction({
          name: "Score",
          connectionId: connection.id,
          model: "openai/gpt-4o-mini",
          inputSchema: {
            type: "object",
            required: ["text"],
            properties: { text: { type: "string" } },
          },
          outputSchema: {
            type: "object",
            required: ["score"],
            properties: { score: { type: "number" } },
          },
          pricing: { inputPerMillion: 1, outputPerMillion: 2 },
        })
      )
      provider.respond = () => ({
        body: mockChatCompletion(JSON.stringify({ score: 0.5 })),
      })

      const success = ok(await runEndpointAction(endpoint.id, { text: "hi" }))
      expect(success).toMatchObject({
        status: "succeeded",
        outcome: {
          endpointId: endpoint.id,
          result: { score: 0.5 },
          usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
          costSource: "pricing",
        },
      })

      // Invalid input: recorded, no provider call, issues + execution returned.
      const calls = provider.requests.length
      const invalid = ok(await runEndpointAction(endpoint.id, { text: 1 }))
      expect(provider.requests.length).toBe(calls)
      expect(invalid).toMatchObject({
        status: "failed",
        error: {
          code: "validation_error",
          details: {
            issues: [expect.objectContaining({ path: "input/text" })],
          },
        },
        execution: { status: "failed", error: { kind: "invalid_input" } },
      })

      // Output not matching the output schema.
      provider.respond = () => ({
        body: mockChatCompletion(JSON.stringify({ score: "high" })),
      })
      const badOutput = ok(await runEndpointAction(endpoint.id, { text: "x" }))
      expect(badOutput).toMatchObject({
        status: "failed",
        error: { code: "provider_error", details: { kind: "invalid_output" } },
        execution: { usage: { totalTokens: 15 } },
      })

      // Provider error.
      provider.respond = () => ({
        status: 401,
        body: { error: { message: "bad key" } },
      })
      const failed = ok(await runEndpointAction(endpoint.id, { text: "x" }))
      expect(failed).toMatchObject({
        status: "failed",
        error: {
          code: "provider_error",
          details: { kind: "http", status: 401 },
        },
      })

      const history = await system.aiExecutions.list({
        endpointId: endpoint.id,
      })
      expect(history.page.total).toBe(4)
      expect(history.data[0].actor).toBe("user:boss")
      if (failed.status === "failed") {
        expect(history.data[0].id).toBe(failed.executionId)
      }

      // Text in / text out: a string is sent as-is, anything else is invalid.
      const text = ok(
        await createEndpointAction({
          name: "Echo",
          connectionId: connection.id,
          model: "openai/gpt-4o-mini",
          inputFormat: "text",
          outputFormat: "text",
        })
      )
      provider.respond = () => ({ body: mockChatCompletion("Hello back\n") })
      expect(ok(await runEndpointAction(text.id, "hello"))).toMatchObject({
        status: "succeeded",
        outcome: { result: "Hello back" },
      })
      expect(provider.requests.at(-1)?.body).toMatchObject({
        messages: [
          { role: "system", content: expect.stringContaining("plain text") },
          { role: "user", content: "hello" },
        ],
      })
      expect(
        ok(await runEndpointAction(text.id, { text: "hello" }))
      ).toMatchObject({
        status: "failed",
        error: { code: "validation_error" },
        execution: { error: { kind: "invalid_input" } },
      })

      // Not recorded: unknown endpoint.
      expect(
        await runEndpointAction("00000000-0000-4000-8000-000000000000", {})
      ).toMatchObject({ ok: false, error: { code: "not_found" } })
    } finally {
      await provider.close()
    }
  })
})
