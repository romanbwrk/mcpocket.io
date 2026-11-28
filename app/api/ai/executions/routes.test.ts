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
import { resetStorageSingleton } from "@mcpocket/core/storage"

import * as foldersRoute from "../../folders/route"
import * as keysRoute from "../../keys/route"
import * as connectionsRoute from "../connections/route"
import * as endpointRoute from "../endpoints/[id]/route"
import * as executeRoute from "../endpoints/[id]/execute/route"
import * as endpointExecutionsRoute from "../endpoints/[id]/executions/route"
import * as endpointsRoute from "../endpoints/route"
import * as executionRoute from "./[id]/route"
import * as executionsRoute from "./route"

const ADMIN = "admin-secret"
const READONLY = "readonly-secret"
let dataDir: string
let provider: MockProvider

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), "mcpocket-ai-history-routes-"))
  vi.stubEnv("DATA_DIR", dataDir)
  vi.stubEnv("STORAGE_DRIVER", "json")
  vi.stubEnv("MCPOCKET_API_KEYS", `ci:${ADMIN},viewer:${READONLY}`)
  vi.stubEnv("MCPOCKET_API_KEY_ROLES", "viewer:readonly")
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
const body = async (res: Response) => res.json()

async function setup() {
  const connection = (
    await body(
      await connectionsRoute.POST(
        req("/api/ai/connections", {
          method: "POST",
          body: json({ name: "Mock", baseUrl: provider.baseUrl }),
        })
      )
    )
  ).data as { id: string }
  const folder = (
    await body(
      await foldersRoute.POST(
        req("/api/folders", { method: "POST", body: json({ name: "A" }) })
      )
    )
  ).data as { id: string }
  const endpoint = async (name: string, folderId: string | null) =>
    (
      await body(
        await endpointsRoute.POST(
          req("/api/ai/endpoints", {
            method: "POST",
            body: json({
              name,
              folderId,
              connectionId: connection.id,
              model: "openai/gpt-4o-mini",
            }),
          })
        )
      )
    ).data as { id: string; slug: string }
  return {
    folder,
    inA: await endpoint("Classify", folder.id),
    root: await endpoint("Summarize", null),
  }
}

const execute = async (ref: string, input: unknown) =>
  (
    await body(
      await executeRoute.POST(
        req(`/api/ai/endpoints/${ref}/execute`, {
          method: "POST",
          body: json({ input }),
        }),
        params({ id: ref })
      )
    )
  ).data as { executionId: string }

const list = (query = "", key = ADMIN) =>
  executionsRoute.GET(req(`/api/ai/executions${query}`, { key }))
const getOne = (id: string, key = ADMIN) =>
  executionRoute.GET(req(`/api/ai/executions/${id}`, { key }), params({ id }))
const listFor = (ref: string, query = "", key = ADMIN) =>
  endpointExecutionsRoute.GET(
    req(`/api/ai/endpoints/${ref}/executions${query}`, { key }),
    params({ id: ref })
  )
const ids = async (res: Response) =>
  (await body(res)).data.map((x: { id: string }) => x.id)

describe("execution history REST", () => {
  it("lists, filters, searches and gets executions", async () => {
    const { inA, root } = await setup()
    provider.respond = () => ({ body: mockChatCompletion("Looks like spam") })
    const x1 = await execute(inA.slug, { text: "Invoice from ACME" })
    const x2 = await execute(root.id, { text: "Weekly report" })
    provider.respond = () => ({ status: 500, body: { error: "boom" } })
    await execute(inA.id, { text: "broken" }).catch(() => null)

    const all = await list("", READONLY)
    expect(all.status).toBe(200)
    const page = await body(all)
    expect(page.page).toEqual({ offset: 0, limit: 100, total: 3 })
    expect(page.data[0]).toMatchObject({
      status: "failed",
      actor: "api_key:ci",
    })
    expect(page.data[0]).not.toHaveProperty("rawResponse")
    expect(page.data[0]).not.toHaveProperty("systemPrompt")

    expect(await ids(await list("?status=succeeded"))).toEqual([
      x2.executionId,
      x1.executionId,
    ])
    expect(await ids(await list("?q=acme"))).toEqual([x1.executionId])
    expect(await ids(await list(`?endpointId=${root.slug}`))).toEqual([
      x2.executionId,
    ])
    expect(
      (await body(await list("?limit=1&offset=2"))).data.map(
        (x: { id: string }) => x.id
      )
    ).toEqual([x1.executionId])
    expect((await list("?status=nope")).status).toBe(400)
    expect((await list("?from=yesterday")).status).toBe(400)
    expect((await list("?endpointId=missing")).status).toBe(404)

    // Per endpoint (id or slug).
    const forA = await body(await listFor(inA.slug, "?status=failed"))
    expect(forA.page.total).toBe(1)
    expect((await body(await listFor(inA.id))).page.total).toBe(2)
    expect((await listFor("missing")).status).toBe(404)

    // One execution, with every detail.
    const one = await getOne(x1.executionId, READONLY)
    expect(one.status).toBe(200)
    expect((await body(one)).data).toMatchObject({
      id: x1.executionId,
      endpointId: inA.id,
      input: { text: "Invoice from ACME" },
      // No own prompt: only the appended rules were sent.
      systemPrompt: expect.stringMatching(
        /^You are called as an automated API endpoint[\s\S]*Respond in plain text only\.$/
      ),
      rawResponse: { id: "chatcmpl-mock" },
      result: "Looks like spam",
    })
    expect((await getOne("00000000-0000-4000-8000-000000000000")).status).toBe(
      404
    )
    expect(
      (await executionsRoute.GET(req("/api/ai/executions", { key: "wrong" })))
        .status
    ).toBe(401)
  })

  it("hides executions of out-of-scope endpoints and drops them with their endpoint", async () => {
    const { folder, inA, root } = await setup()
    provider.respond = () => ({ body: mockChatCompletion("ok") })
    const xa = await execute(inA.id, {})
    const xr = await execute(root.id, {})

    const scopedKey = (
      await body(
        await keysRoute.POST(
          req("/api/keys", {
            method: "POST",
            body: json({
              id: "folder-a",
              role: "readonly",
              scope: { folderIds: [folder.id] },
            }),
          })
        )
      )
    ).secret as string
    expect(await ids(await list("", scopedKey))).toEqual([xa.executionId])
    expect((await getOne(xa.executionId, scopedKey)).status).toBe(200)
    expect((await getOne(xr.executionId, scopedKey)).status).toBe(404)
    expect((await listFor(root.slug, "", scopedKey)).status).toBe(404)
    expect((await list(`?endpointId=${root.id}`, scopedKey)).status).toBe(404)

    await endpointRoute.DELETE(
      req(`/api/ai/endpoints/${root.id}`, { method: "DELETE" }),
      params({ id: root.id })
    )
    expect((await getOne(xr.executionId)).status).toBe(404)
    expect(await ids(await list())).toEqual([xa.executionId])
  })
})
