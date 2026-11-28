import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { resetRateLimiters } from "@mcpocket/core/api/rate-limit"
import { resetStorageSingleton } from "@mcpocket/core/storage"

import * as folderRoute from "../../folders/[id]/route"
import * as foldersRoute from "../../folders/route"
import * as treeRoute from "../../folders/tree/route"
import * as keysRoute from "../../keys/route"
import * as connectionRoute from "../connections/[id]/route"
import * as connectionOptionsRoute from "../connections/options/route"
import * as connectionsRoute from "../connections/route"
import * as endpointRoute from "./[id]/route"
import * as endpointsRoute from "./route"

const ADMIN = "admin-secret"
const OPERATOR = "operator-secret"
const READONLY = "readonly-secret"
let dataDir: string

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), "mcpocket-ai-ep-routes-"))
  vi.stubEnv("DATA_DIR", dataDir)
  vi.stubEnv("STORAGE_DRIVER", "json")
  vi.stubEnv(
    "MCPOCKET_API_KEYS",
    `ci:${ADMIN},ops:${OPERATOR},viewer:${READONLY}`
  )
  vi.stubEnv("MCPOCKET_API_KEY_ROLES", "ops:operator,viewer:readonly")
  vi.stubEnv("MCPOCKET_ENCRYPTION_KEY", "route-test-encryption-secret")
  await resetStorageSingleton()
  resetRateLimiters()
})
afterEach(async () => {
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

async function setup() {
  const connection = (
    await (
      await connectionsRoute.POST(
        req("/api/ai/connections", {
          method: "POST",
          body: json({ name: "Local", baseUrl: "http://127.0.0.1:1/v1" }),
        })
      )
    ).json()
  ).data as { id: string }
  const folder = async (name: string, parentId?: string) =>
    (
      await (
        await foldersRoute.POST(
          req("/api/folders", {
            method: "POST",
            body: json({ name, parentId }),
          })
        )
      ).json()
    ).data as { id: string }
  const a = await folder("A")
  const b = await folder("B")
  return { connectionId: connection.id, a, b }
}

const createEndpoint = (body: Record<string, unknown>, key = ADMIN) =>
  endpointsRoute.POST(
    req("/api/ai/endpoints", { method: "POST", key, body: json(body) })
  )

describe("AI endpoints REST API", () => {
  it("CRUD + move, by id or slug, paginated list by folder", async () => {
    const { connectionId, a, b } = await setup()
    const res = await createEndpoint({
      folderId: a.id,
      name: "Summarize",
      connectionId,
      model: "openai/gpt-4o-mini",
      systemPrompt: "Summarize.",
      inputSchema: { type: "object" },
    })
    expect(res.status).toBe(201)
    const { data: ep } = await res.json()
    expect(ep).toMatchObject({
      slug: "summarize",
      folderId: a.id,
      inputFormat: "json",
      outputFormat: "text",
    })

    const bySlug = await endpointRoute.GET(
      req("/api/ai/endpoints/summarize"),
      params({ id: "summarize" })
    )
    expect((await bySlug.json()).data.id).toBe(ep.id)

    const patched = await endpointRoute.PATCH(
      req(`/api/ai/endpoints/${ep.id}`, {
        method: "PATCH",
        body: json({
          folderId: b.id,
          pricing: { inputPerMillion: 1, outputPerMillion: 2 },
        }),
      }),
      params({ id: ep.id })
    )
    expect(patched.status).toBe(200)
    expect((await patched.json()).data).toMatchObject({
      folderId: b.id,
      pricing: { inputPerMillion: 1, outputPerMillion: 2 },
    })

    await createEndpoint({
      name: "Top",
      connectionId,
      model: "m",
    })
    const top = await (
      await endpointsRoute.GET(req("/api/ai/endpoints?folderId=null"))
    ).json()
    expect(top.data.map((e: { name: string }) => e.name)).toEqual(["Top"])
    const paged = await (
      await endpointsRoute.GET(req("/api/ai/endpoints?limit=1&offset=1"))
    ).json()
    expect(paged.page).toEqual({ offset: 1, limit: 1, total: 2 })
    expect(paged.data.map((e: { name: string }) => e.name)).toEqual(["Top"])

    const tree = await (await treeRoute.GET(req("/api/folders/tree"))).json()
    expect(tree.rootEndpoints.map((e: { name: string }) => e.name)).toEqual([
      "Top",
    ])
    const nodeB = tree.data.find((f: { id: string }) => f.id === b.id)
    expect(nodeB.endpoints.map((e: { id: string }) => e.id)).toEqual([ep.id])
    expect(nodeB.tubes).toEqual([])

    // A folder holding endpoints is not empty; recursive delete takes them.
    const notEmpty = await folderRoute.DELETE(
      req(`/api/folders/${b.id}`, { method: "DELETE" }),
      params({ id: b.id })
    )
    expect(notEmpty.status).toBe(409)
    expect((await notEmpty.json()).error.details).toMatchObject({
      endpoints: 1,
    })

    const del = await endpointRoute.DELETE(
      req("/api/ai/endpoints/summarize", { method: "DELETE" }),
      params({ id: "summarize" })
    )
    expect(del.status).toBe(204)
    const gone = await endpointRoute.GET(
      req(`/api/ai/endpoints/${ep.id}`),
      params({ id: ep.id })
    )
    expect(gone.status).toBe(404)
  })

  it("rejects invalid schemas, unknown connections and taken slugs", async () => {
    const { connectionId } = await setup()
    const bad = await createEndpoint({
      name: "x",
      connectionId,
      model: "m",
      outputSchema: { type: "nope" },
    })
    expect(bad.status).toBe(400)
    expect((await bad.json()).error.message).toBe(
      "outputSchema is not a valid JSON Schema"
    )
    const textWithSchema = await createEndpoint({
      name: "x",
      connectionId,
      model: "m",
      inputFormat: "text",
      inputSchema: { type: "object" },
    })
    expect(textWithSchema.status).toBe(400)
    expect((await textWithSchema.json()).error.details).toEqual([
      expect.objectContaining({ path: "inputSchema" }),
    ])
    const unknown = await createEndpoint({
      name: "x",
      connectionId: "00000000-0000-4000-8000-000000000009",
      model: "m",
    })
    expect(unknown.status).toBe(400)
    expect(
      (await createEndpoint({ name: "x", slug: "x", connectionId, model: "m" }))
        .status
    ).toBe(201)
    expect(
      (await createEndpoint({ name: "y", slug: "x", connectionId, model: "m" }))
        .status
    ).toBe(409)

    // A used connection cannot be deleted.
    const delConn = await connectionRoute.DELETE(
      req(`/api/ai/connections/${connectionId}`, { method: "DELETE" }),
      params({ id: connectionId })
    )
    expect(delConn.status).toBe(409)
    expect((await delConn.json()).error.details).toEqual({
      dependents: { endpoint: 1 },
    })
  })

  it("enforces permissions and API key scopes", async () => {
    const { connectionId, a, b } = await setup()
    const inA = (
      await (
        await createEndpoint(
          { folderId: a.id, name: "In A", connectionId, model: "m" },
          OPERATOR
        )
      ).json()
    ).data
    const inB = (
      await (
        await createEndpoint({
          folderId: b.id,
          name: "In B",
          connectionId,
          model: "m",
        })
      ).json()
    ).data

    // Readonly: read yes, write no.
    expect(
      (await endpointsRoute.GET(req("/api/ai/endpoints", { key: READONLY })))
        .status
    ).toBe(200)
    expect(
      (await createEndpoint({ name: "z", connectionId, model: "m" }, READONLY))
        .status
    ).toBe(403)

    // Connection picker for operators (not the admin-only listing).
    const options = await connectionOptionsRoute.GET(
      req("/api/ai/connections/options", { key: OPERATOR })
    )
    expect((await options.json()).data).toEqual([
      { id: connectionId, name: "Local", adapter: "openai-compatible" },
    ])

    const key = async (id: string, scope: unknown) =>
      (
        await (
          await keysRoute.POST(
            req("/api/keys", {
              method: "POST",
              body: json({ id, role: "operator", scope }),
            })
          )
        ).json()
      ).secret as string
    const folderKey = await key("folder-a", { folderIds: [a.id] })
    const singleKey = await key("one-endpoint", { endpointIds: [inB.id] })

    const list = async (secret: string) =>
      (
        await (
          await endpointsRoute.GET(req("/api/ai/endpoints", { key: secret }))
        ).json()
      ).data.map((e: { id: string }) => e.id)
    expect(await list(folderKey)).toEqual([inA.id])
    expect(await list(singleKey)).toEqual([inB.id])

    const get = (secret: string, id: string) =>
      endpointRoute.GET(
        req(`/api/ai/endpoints/${id}`, { key: secret }),
        params({ id })
      )
    expect((await get(folderKey, inA.slug)).status).toBe(200)
    expect((await get(folderKey, inB.id)).status).toBe(404)
    expect((await get(singleKey, inB.slug)).status).toBe(200)
    expect((await get(singleKey, inA.id)).status).toBe(404)

    const tree = await (
      await treeRoute.GET(req("/api/folders/tree", { key: singleKey }))
    ).json()
    expect(tree.data.map((f: { id: string }) => f.id)).toEqual([b.id])
    expect(tree.data[0].endpoints.map((e: { id: string }) => e.id)).toEqual([
      inB.id,
    ])
    expect(tree.rootEndpoints).toEqual([])

    // Out-of-scope writes are 404; root is out of a folder key's scope.
    const move = await endpointRoute.PATCH(
      req(`/api/ai/endpoints/${inB.id}`, {
        method: "PATCH",
        key: folderKey,
        body: json({ folderId: a.id }),
      }),
      params({ id: inB.id })
    )
    expect(move.status).toBe(404)
    expect(
      (
        await createEndpoint(
          { name: "root", connectionId, model: "m" },
          folderKey
        )
      ).status
    ).toBe(403)
  })
})
