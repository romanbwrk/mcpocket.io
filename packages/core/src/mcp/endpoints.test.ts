import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  mockChatCompletion,
  startMockProvider,
  type MockProvider,
} from "../ai/testing/mock-provider"
import { makeScope, type AccessScope, type Role } from "../domain/access"
import type { Actor } from "../domain/actor"
import type { AiEndpoint } from "../domain/schemas"
import {
  createServiceContext,
  createServices,
  type ServiceContext,
  type Services,
} from "../services"
import type { Storage } from "../storage"
import { createJsonStorage } from "../storage/json/json-storage"

import { narrowActor, scopedTools, type ScopeTarget } from "./connection-scope"
import { createMcpServer } from "./server"

/** AI endpoints over MCP (ai-endpoints/06), against a mock provider. */

let dataDir: string
let storage: Storage
let ctx: ServiceContext
let provider: MockProvider
let admin: Services
let connectionId: string
const clients: Client[] = []

const agent = (role: Role = "agent", scope: AccessScope | null = null) =>
  ({
    kind: "agent",
    id: "runner",
    viaKeyId: "k",
    access: { role, scope },
  }) satisfies Actor

async function connect(actor: Actor, target?: ScopeTarget) {
  const bound = target ? narrowActor(actor, target) : actor
  const server = createMcpServer({
    services: async () => createServices(ctx, bound),
    ...(target && { tools: scopedTools(target) }),
  })
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  await server.connect(serverSide)
  const client = new Client({ name: "test", version: "1.0.0" })
  await client.connect(clientSide)
  clients.push(client)
  return client
}

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown> = {}
) {
  const result = (await client.callTool({
    name,
    arguments: args,
  })) as CallToolResult
  const body = JSON.parse((result.content[0] as { text: string }).text)
  return { body, isError: result.isError === true }
}
async function ok(client: Client, name: string, args = {}) {
  const res = await call(client, name, args)
  expect(res.isError, JSON.stringify(res.body)).toBe(false)
  return res.body
}
async function fails(client: Client, name: string, args = {}) {
  const res = await call(client, name, args)
  expect(res.isError, JSON.stringify(res.body)).toBe(true)
  return res.body.error as {
    code: string
    message: string
    details?: Record<string, unknown>
  }
}

const createEndpoint = (input: Record<string, unknown>) =>
  admin.aiEndpoints.create({
    systemPrompt: "Classify the text.",
    connectionId,
    model: "openai/gpt-4o-mini",
    ...input,
  }) as Promise<AiEndpoint>

beforeEach(async () => {
  vi.stubEnv("MCPOCKET_ENCRYPTION_KEY", "mcp-endpoints-test-secret")
  dataDir = await mkdtemp(path.join(tmpdir(), "mcpocket-mcp-endpoints-"))
  storage = await createJsonStorage({ dataDir })
  ctx = createServiceContext(storage)
  provider = await startMockProvider()
  admin = createServices(ctx, { kind: "user", id: "admin" })
  connectionId = (
    await admin.aiConnections.create({
      name: "Mock",
      baseUrl: provider.baseUrl,
      apiKey: "sk-test-1234",
    })
  ).id
})
afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()))
  vi.unstubAllEnvs()
  await provider.close()
  await storage.close()
  await rm(dataDir, { recursive: true, force: true })
})

describe("AI endpoint MCP tools", () => {
  it("lists, describes and executes endpoints; the execution records the MCP caller", async () => {
    const folder = await admin.folders.create({ name: "AI" })
    const classify = await createEndpoint({
      folderId: folder.id,
      name: "Classify",
      description: "Spam or ham",
      inputSchema: {
        type: "object",
        properties: { text: { type: "string" } },
        required: ["text"],
      },
      outputSchema: {
        type: "object",
        properties: { label: { type: "string" } },
        required: ["label"],
      },
    })
    const top = await createEndpoint({ name: "Top level" })
    const client = await connect(agent())

    const { tools } = await client.listTools()
    const names = tools.map((t) => t.name)
    expect(names).toEqual(
      expect.arrayContaining([
        "list_endpoints",
        "get_endpoint",
        "execute_endpoint",
      ])
    )
    expect(
      tools.find((t) => t.name === "execute_endpoint")!.inputSchema
    ).toMatchObject({ type: "object", required: ["id"] })

    const all = await ok(client, "list_endpoints")
    expect(all.page).toEqual({ offset: 0, limit: 100, total: 2 })
    expect(all.data[0]).toEqual({
      id: classify.id,
      folderId: folder.id,
      name: "Classify",
      slug: "classify",
      description: "Spam or ham",
      model: "openai/gpt-4o-mini",
      inputFormat: "json",
      outputFormat: "json",
      hasInputSchema: true,
      hasOutputSchema: true,
    })
    expect(
      (await ok(client, "list_endpoints", { folderId: null })).data.map(
        (e: { id: string }) => e.id
      )
    ).toEqual([top.id])
    expect(
      (await ok(client, "list_endpoints", { folderId: folder.id })).data.map(
        (e: { id: string }) => e.id
      )
    ).toEqual([classify.id])

    const described = await ok(client, "get_endpoint", { id: "classify" })
    expect(described.data).toMatchObject({
      id: classify.id,
      systemPrompt: "Classify the text.",
      inputSchema: classify.inputSchema,
      outputSchema: classify.outputSchema,
    })
    expect(
      (await ok(client, "get_endpoint", { id: classify.id })).data.id
    ).toBe(classify.id)

    provider.respond = () => ({
      body: mockChatCompletion(JSON.stringify({ label: "spam" })),
    })
    const { data: out } = await ok(client, "execute_endpoint", {
      id: "classify",
      input: { text: "Buy now!!!" },
    })
    expect(out).toMatchObject({
      endpointId: classify.id,
      status: "succeeded",
      result: { label: "spam" },
      model: "openai/gpt-4o-mini",
    })
    const stored = await storage.aiExecutions.get(out.executionId)
    expect(stored).toMatchObject({
      actor: "agent:runner",
      status: "succeeded",
      input: { text: "Buy now!!!" },
    })
    const history = await admin.aiExecutions.list({ actor: "agent:runner" })
    expect(history.data.map((e) => e.id)).toEqual([out.executionId])
  })

  it("exposes formats and executes a text endpoint with a string input", async () => {
    await createEndpoint({
      name: "Rewrite",
      inputFormat: "text",
      outputFormat: "text",
    })
    const client = await connect(agent())
    const listed = await ok(client, "list_endpoints")
    expect(listed.data[0]).toMatchObject({
      slug: "rewrite",
      inputFormat: "text",
      outputFormat: "text",
      hasInputSchema: false,
      hasOutputSchema: false,
    })

    provider.respond = () => ({ body: mockChatCompletion("  Hello there.\n") })
    const { data: out } = await ok(client, "execute_endpoint", {
      id: "rewrite",
      input: "hi",
    })
    expect(out.result).toBe("Hello there.")
    const [request] = provider.requests
    const body = request.body as {
      messages: { role: string; content: string }[]
    }
    expect(body.messages[0].role).toBe("system")
    expect(body.messages[0].content).toMatch(
      /^Classify the text\.\n\nYou are called as an automated API endpoint/
    )
    expect(body.messages[1]).toEqual({ role: "user", content: "hi" })
    expect(body).not.toHaveProperty("response_format")

    const invalid = await fails(client, "execute_endpoint", {
      id: "rewrite",
      input: { text: "hi" },
    })
    expect(invalid.code).toBe("validation_error")
    expect(invalid.details).toMatchObject({ executionId: expect.any(String) })
    expect(provider.requests).toHaveLength(1)
  })

  it("returns validation and provider failures as tool errors carrying the execution id", async () => {
    await createEndpoint({
      name: "Strict",
      inputSchema: {
        type: "object",
        properties: { text: { type: "string" } },
        required: ["text"],
      },
    })
    const client = await connect(agent())

    const invalid = await fails(client, "execute_endpoint", {
      id: "strict",
      input: { nope: 1 },
    })
    expect(invalid.code).toBe("validation_error")
    expect(invalid.details).toMatchObject({
      executionId: expect.any(String),
      issues: expect.any(Array),
    })
    expect(provider.requests).toHaveLength(0)

    provider.respond = () => ({
      status: 500,
      body: { error: { message: "boom" } },
    })
    const failed = await fails(client, "execute_endpoint", {
      id: "strict",
      input: { text: "hi" },
    })
    expect(failed.code).toBe("provider_error")
    expect(failed.details).toMatchObject({
      executionId: expect.any(String),
      kind: "http",
    })
    const recorded = await storage.aiExecutions.get(
      failed.details!.executionId as string
    )
    expect(recorded).toMatchObject({ status: "failed", actor: "agent:runner" })

    expect(
      (await fails(client, "execute_endpoint", { id: "strict", extra: 1 })).code
    ).toBe("validation_error")
    expect((await fails(client, "get_endpoint", { id: "" })).code).toBe(
      "validation_error"
    )
    expect((await fails(client, "get_endpoint", { id: "missing" })).code).toBe(
      "not_found"
    )
  })

  it("follows role permissions: readonly can list and describe but not execute", async () => {
    await createEndpoint({ name: "Echo" })
    const client = await connect(agent("readonly"))
    const names = (await client.listTools()).tools.map((t) => t.name)
    expect(names).toEqual(
      expect.arrayContaining(["list_endpoints", "get_endpoint"])
    )
    expect(names).not.toContain("execute_endpoint")
    expect((await ok(client, "list_endpoints")).data).toHaveLength(1)
    expect((await fails(client, "execute_endpoint", { id: "echo" })).code).toBe(
      "forbidden"
    )
    expect(await storage.aiExecutions.count({})).toBe(0)
  })

  it("folder-bound connections see and call only the subtree's endpoints", async () => {
    const bound = await admin.folders.create({ name: "bound" })
    const child = await admin.folders.create({
      name: "child",
      parentId: bound.id,
    })
    const outside = await admin.folders.create({ name: "outside" })
    const inner = await createEndpoint({ name: "Inner", folderId: child.id })
    const outer = await createEndpoint({ name: "Outer", folderId: outside.id })
    const top = await createEndpoint({ name: "Top" })

    const client = await connect(agent("admin"), {
      kind: "folder",
      id: bound.id,
    })
    const listed = await ok(client, "list_endpoints")
    expect(listed.data.map((e: { id: string }) => e.id)).toEqual([inner.id])
    expect(listed.page.total).toBe(1)
    const { data: tree } = await ok(client, "get_folder_tree")
    expect(JSON.stringify(tree)).toContain(inner.id)
    expect(JSON.stringify(tree)).not.toContain(outer.id)

    expect((await ok(client, "get_endpoint", { id: "inner" })).data.id).toBe(
      inner.id
    )
    const out = await ok(client, "execute_endpoint", { id: inner.id })
    expect(out.data.status).toBe("succeeded")

    for (const ref of [outer.id, outer.slug, top.slug]) {
      expect((await fails(client, "get_endpoint", { id: ref })).code, ref).toBe(
        "not_found"
      )
      expect(
        (await fails(client, "execute_endpoint", { id: ref })).code,
        ref
      ).toBe("not_found")
    }
    expect(
      (await fails(client, "list_endpoints", { folderId: outside.id })).code
    ).toBe("not_found")
    // Only the in-scope call reached the provider and was recorded.
    expect(await storage.aiExecutions.count({})).toBe(1)
  })

  it("a key scoped to a folder only reaches that folder's endpoints", async () => {
    const mine = await admin.folders.create({ name: "mine" })
    const own = await createEndpoint({ name: "Own", folderId: mine.id })
    const other = await createEndpoint({ name: "Other" })
    const client = await connect(
      agent("agent", makeScope({ folderIds: [mine.id] }))
    )
    expect(
      (await ok(client, "list_endpoints")).data.map((e: { id: string }) => e.id)
    ).toEqual([own.id])
    expect(
      (await fails(client, "execute_endpoint", { id: other.slug })).code
    ).toBe("not_found")
    expect(
      (await ok(client, "execute_endpoint", { id: own.slug })).data.status
    ).toBe("succeeded")
  })

  it("tube-bound connections do not offer the endpoint tools", async () => {
    const tube = await admin.tubes.create({ name: "t" })
    const client = await connect(agent(), { kind: "tube", id: tube.id })
    const names = (await client.listTools()).tools.map((t) => t.name)
    expect(names).not.toContain("list_endpoints")
    expect(names).not.toContain("execute_endpoint")
  })
})
