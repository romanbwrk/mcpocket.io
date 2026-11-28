import { randomBytes } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { makeScope, type AccessScope, type Role } from "../domain/access"
import { endpointFormats } from "../domain/ai-endpoint-format"
import { EventBus } from "../events/bus"
import type { DomainEvent } from "../events/types"
import type { Storage } from "../storage"
import { createJsonStorage } from "../storage/json/json-storage"
import {
  connectMongo,
  createMongoStorage,
} from "../storage/mongo/mongo-storage"
import { createSqliteStorage } from "../storage/sqlite/sqlite-storage"
import { makeAiConnection } from "../storage/testing/contract"

import { slugify } from "./ai-endpoints"
import { createServiceContext, createServices } from "./index"

/**
 * AI endpoints (ai-endpoints/03) on every storage driver. MongoDB runs when
 * `MONGODB_TEST_URI` is set.
 */
const MONGO_URI = process.env.MONGODB_TEST_URI?.trim()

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
    const dir = await mkdtemp(path.join(tmpdir(), "mcpocket-ai-ep-"))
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

describe("slugify", () => {
  it("derives URL-safe slugs from names", () => {
    expect(slugify("Summarize Ticket!")).toBe("summarize-ticket")
    expect(slugify("  Crème brûlée  ")).toBe("creme-brulee")
    expect(slugify("!!!")).toBe("endpoint")
    expect(slugify("2f1c6a0e-1d2b-4c3d-8e4f-5a6b7c8d9e0f")).toBe(
      "endpoint-2f1c6a0e-1d2b-4c3d-8e4f-5a6b7c8d9e0f"
    )
  })
})

for (const driver of drivers) {
  describe.skipIf(driver.skip)(
    `AI endpoints on ${driver.name}`,
    { timeout: 30_000 },
    () => {
      let storage: Storage
      let dispose: () => Promise<void>
      let events: DomainEvent[]
      let admin: ReturnType<typeof createServices>
      let connectionId: string
      const as = (role: Role, scope: AccessScope | null = null) =>
        createServices(createServiceContext(storage), {
          kind: "api_key",
          id: "k",
          access: { role, scope },
        })

      beforeEach(async () => {
        ;({ storage, dispose } = await driver.open())
        events = []
        const bus = new EventBus()
        bus.subscribe((e) => void events.push(e))
        admin = createServices(createServiceContext(storage, { events: bus }), {
          kind: "user",
          id: "admin",
        })
        connectionId = (await storage.aiConnections.create(makeAiConnection()))
          .id
      })
      afterEach(() => dispose())

      const base = () => ({
        name: "Summarize ticket",
        connectionId,
        model: "openai/gpt-4o-mini",
      })

      it("creates, reads by id or slug, updates, moves and deletes", async () => {
        const folder = await admin.folders.create({ name: "AI" })
        const ep = await admin.aiEndpoints.create({
          ...base(),
          folderId: folder.id,
          description: "Short summary",
          systemPrompt: "Summarize the ticket.",
          params: { temperature: 0.2, maxTokens: 300, stop: "END" },
          inputSchema: {
            type: "object",
            properties: { text: { type: "string" } },
            required: ["text"],
          },
          outputSchema: {
            type: "object",
            properties: { summary: { type: "string" } },
          },
          pricing: { inputPerMillion: 0.15, outputPerMillion: 0.6 },
        })
        expect(ep).toMatchObject({
          folderId: folder.id,
          slug: "summarize-ticket",
          systemPrompt: "Summarize the ticket.",
          params: { temperature: 0.2, maxTokens: 300, stop: ["END"] },
        })
        expect(await admin.aiEndpoints.get(ep.id)).toEqual(ep)
        expect(await admin.aiEndpoints.get("summarize-ticket")).toEqual(ep)

        // Derived slugs are made unique; explicit ones must be free.
        const twin = await admin.aiEndpoints.create(base())
        expect(twin).toMatchObject({
          slug: "summarize-ticket-2",
          folderId: null,
          systemPrompt: "",
        })
        await expect(
          admin.aiEndpoints.create({ ...base(), slug: "summarize-ticket" })
        ).rejects.toMatchObject({ code: "conflict" })
        await expect(
          admin.aiEndpoints.update(twin.id, { slug: "summarize-ticket" })
        ).rejects.toMatchObject({ code: "conflict" })

        const updated = await admin.aiEndpoints.update("summarize-ticket", {
          slug: "summarize",
          params: null,
          description: null,
          model: "anthropic/claude-haiku",
        })
        expect(updated).toMatchObject({
          slug: "summarize",
          model: "anthropic/claude-haiku",
        })
        expect(updated).not.toHaveProperty("params")
        expect(updated).not.toHaveProperty("description")
        await expect(
          admin.aiEndpoints.get("summarize-ticket")
        ).rejects.toMatchObject({ code: "not_found" })

        const moved = await admin.aiEndpoints.move("summarize", null)
        expect(moved.folderId).toBeNull()

        const page = await admin.aiEndpoints.list({ folderId: "null" })
        expect(page.page.total).toBe(2)
        expect(
          (await admin.aiEndpoints.list({ limit: 1, offset: 1 })).data.map(
            (e) => e.id
          )
        ).toEqual([twin.id])
        expect(
          (await admin.aiEndpoints.list({ folderId: folder.id })).page.total
        ).toBe(0)
        expect(
          (await admin.aiEndpoints.list({ connectionId })).page.total
        ).toBe(2)

        await admin.aiEndpoints.delete("summarize")
        await expect(admin.aiEndpoints.get(ep.id)).rejects.toMatchObject({
          code: "not_found",
        })

        expect(events.map((e) => e.type)).toEqual([
          "folder.created",
          "endpoint.created",
          "endpoint.created",
          "endpoint.updated",
          "endpoint.updated",
          "endpoint.deleted",
        ])
        const audit = await admin.apiKeys.auditLog({
          targetType: "ai_endpoint",
        })
        expect(
          audit.data
            .filter((a) => a.targetId === ep.id)
            .map((a) => a.action)
            .reverse()
        ).toEqual([
          "ai_endpoint.created",
          "ai_endpoint.updated",
          "ai_endpoint.updated",
          "ai_endpoint.deleted",
        ])
        const update = audit.data.find(
          (a) => a.targetId === ep.id && a.action === "ai_endpoint.updated"
        )
        expect(update).toMatchObject({
          targetType: "ai_endpoint",
          actor: "user:admin",
        })
      })

      it("does nothing (no event, no audit) on a no-op update", async () => {
        const ep = await admin.aiEndpoints.create(base())
        events.length = 0
        expect(
          await admin.aiEndpoints.update(ep.id, { model: ep.model })
        ).toEqual(ep)
        expect(events).toEqual([])
      })

      it("validates schemas, connection, folder and slug", async () => {
        await expect(
          admin.aiEndpoints.create({
            ...base(),
            inputSchema: { type: "nope" },
          })
        ).rejects.toMatchObject({
          code: "validation_error",
          message: "inputSchema is not a valid JSON Schema",
        })
        await expect(
          admin.aiEndpoints.create({
            ...base(),
            outputSchema: { type: 42 },
          })
        ).rejects.toMatchObject({
          code: "validation_error",
          message: "outputSchema is not a valid JSON Schema",
        })
        await expect(
          admin.aiEndpoints.create({
            ...base(),
            connectionId: "00000000-0000-4000-8000-000000000009",
          })
        ).rejects.toMatchObject({
          code: "validation_error",
          details: [{ path: "connectionId", message: "Unknown AI connection" }],
        })
        await expect(
          admin.aiEndpoints.create({
            ...base(),
            folderId: "00000000-0000-4000-8000-000000000009",
          })
        ).rejects.toMatchObject({ code: "not_found" })
        await expect(
          admin.aiEndpoints.create({ ...base(), slug: "Bad Slug" })
        ).rejects.toMatchObject({ name: "ZodError" })
        await expect(
          admin.aiEndpoints.create({
            ...base(),
            params: { temperature: 5 },
          })
        ).rejects.toMatchObject({ name: "ZodError" })

        const ep = await admin.aiEndpoints.create(base())
        await expect(
          admin.aiEndpoints.update(ep.id, {
            connectionId: "00000000-0000-4000-8000-000000000009",
          })
        ).rejects.toMatchObject({ code: "validation_error" })
        await expect(
          admin.aiEndpoints.update(ep.id, { outputSchema: { type: "x" } })
        ).rejects.toMatchObject({ code: "validation_error" })
        expect(await storage.aiEndpoints.count()).toBe(1)
      })

      it("stores input / output formats and keeps schemas on json sides", async () => {
        // Defaults: input json; output json with a schema, else text.
        const plain = await admin.aiEndpoints.create(base())
        expect(plain).toMatchObject({
          inputFormat: "json",
          outputFormat: "text",
        })
        const structured = await admin.aiEndpoints.create({
          ...base(),
          outputSchema: { type: "object" },
        })
        expect(structured).toMatchObject({ outputFormat: "json" })
        const text = await admin.aiEndpoints.create({
          ...base(),
          inputFormat: "text",
          outputFormat: "text",
        })
        expect(await storage.aiEndpoints.get(text.id)).toMatchObject({
          inputFormat: "text",
          outputFormat: "text",
        })

        // A schema on a text side is a 400 on that field.
        await expect(
          admin.aiEndpoints.create({
            ...base(),
            inputFormat: "text",
            inputSchema: { type: "string" },
          })
        ).rejects.toMatchObject({
          code: "validation_error",
          details: [expect.objectContaining({ path: "inputSchema" })],
        })
        await expect(
          admin.aiEndpoints.create({
            ...base(),
            outputFormat: "text",
            outputSchema: { type: "object" },
          })
        ).rejects.toMatchObject({
          code: "validation_error",
          details: [expect.objectContaining({ path: "outputSchema" })],
        })
        await expect(
          admin.aiEndpoints.update(structured.id, { outputFormat: "text" })
        ).rejects.toMatchObject({
          code: "validation_error",
          details: [expect.objectContaining({ path: "outputSchema" })],
        })
        await expect(
          admin.aiEndpoints.update(text.id, {
            inputFormat: "text",
            inputSchema: { type: "object" },
          })
        ).rejects.toMatchObject({
          details: [expect.objectContaining({ path: "inputSchema" })],
        })
        await expect(
          admin.aiEndpoints.create({ ...base(), inputFormat: "xml" })
        ).rejects.toMatchObject({ name: "ZodError" })

        // Switching to text together with removing the schema is fine.
        expect(
          await admin.aiEndpoints.update(structured.id, {
            outputFormat: "text",
            outputSchema: null,
          })
        ).toMatchObject({ outputFormat: "text" })
        // A schema without its format implies json.
        expect(
          await admin.aiEndpoints.update(text.id, {
            outputSchema: { type: "object" },
          })
        ).toMatchObject({ inputFormat: "text", outputFormat: "json" })
        // JSON output without a schema stays json.
        expect(
          await admin.aiEndpoints.update(text.id, { outputSchema: null })
        ).toMatchObject({ outputFormat: "json" })
      })

      it("reads endpoints stored before formats existed with today's behaviour", async () => {
        const legacy = await admin.aiEndpoints.create({
          ...base(),
          outputSchema: { type: "object" },
        })
        // Strip the stored formats, as in data written by older versions.
        await storage.aiEndpoints.update(legacy.id, {
          inputFormat: undefined,
          outputFormat: undefined,
        })
        const stored = await storage.aiEndpoints.get(legacy.id)
        expect(stored).not.toHaveProperty("inputFormat")
        expect(endpointFormats(stored!)).toEqual({
          input: "json",
          output: "json",
        })
        // Readers get the effective formats filled in.
        expect(await admin.aiEndpoints.get(legacy.id)).toMatchObject({
          inputFormat: "json",
          outputFormat: "json",
        })
        expect(
          (await admin.aiEndpoints.list()).data.find((e) => e.id === legacy.id)
        ).toMatchObject({ inputFormat: "json", outputFormat: "json" })
        // Re-saving the effective formats is a no-op.
        events.length = 0
        await admin.aiEndpoints.update(legacy.id, {
          inputFormat: "json",
          outputFormat: "json",
        })
        expect(events).toEqual([])
      })

      it("is a folder leaf: tree, not-empty check and recursive delete", async () => {
        const a = await admin.folders.create({ name: "A" })
        const b = await admin.folders.create({ name: "B", parentId: a.id })
        const inB = await admin.aiEndpoints.create({
          ...base(),
          folderId: b.id,
        })
        const root = await admin.aiEndpoints.create({
          ...base(),
          name: "Root",
        })

        const h = await admin.folders.hierarchy()
        expect(h.endpoints.map((e) => e.id)).toEqual([root.id])
        expect(h.folders[0].endpoints).toEqual([])
        expect(h.folders[0].children[0].endpoints.map((e) => e.id)).toEqual([
          inB.id,
        ])

        await expect(admin.folders.delete(b.id)).rejects.toMatchObject({
          code: "conflict",
          message: `Folder "${b.id}" is not empty (0 subfolder(s), 1 endpoint(s))`,
          details: { subfolders: 0, tubes: 0, endpoints: 1 },
        })

        events.length = 0
        await admin.folders.delete(a.id, { recursive: true })
        expect(await storage.aiEndpoints.count()).toBe(1)
        expect(events.map((e) => e.type)).toEqual([
          "endpoint.deleted",
          "folder.deleted",
          "folder.deleted",
        ])
        expect(
          await storage.audit.count({
            targetId: inB.id,
            targetType: "ai_endpoint",
          })
        ).toBe(2) // created + deleted
      })

      it("applies API key scopes like for tubes", async () => {
        const a = await admin.folders.create({ name: "A" })
        const a1 = await admin.folders.create({ name: "A1", parentId: a.id })
        const b = await admin.folders.create({ name: "B" })
        const inA1 = await admin.aiEndpoints.create({
          ...base(),
          name: "in A1",
          folderId: a1.id,
        })
        const inB = await admin.aiEndpoints.create({
          ...base(),
          name: "in B",
          folderId: b.id,
        })
        const root = await admin.aiEndpoints.create({ ...base(), name: "root" })
        const tube = await admin.tubes.create({ name: "t", folderId: a1.id })

        // Folder scope: the whole subtree, tubes and endpoints alike.
        const scopedA = as("operator", makeScope({ folderIds: [a.id] }))
        expect(await scopedA.aiEndpoints.get(inA1.id)).toEqual(inA1)
        expect(await scopedA.aiEndpoints.get(inA1.slug)).toEqual(inA1)
        expect(await scopedA.tubes.get(tube.id)).toEqual(tube)
        for (const ref of [inB.id, inB.slug, root.id]) {
          await expect(scopedA.aiEndpoints.get(ref)).rejects.toMatchObject({
            code: "not_found",
          })
        }
        expect(
          (await scopedA.aiEndpoints.list()).data.map((e) => e.id)
        ).toEqual([inA1.id])
        await expect(
          scopedA.aiEndpoints.list({ folderId: b.id })
        ).rejects.toMatchObject({ code: "not_found" })
        await expect(
          scopedA.aiEndpoints.update(inB.id, { name: "x" })
        ).rejects.toMatchObject({ code: "not_found" })
        await expect(scopedA.aiEndpoints.delete(root.id)).rejects.toMatchObject(
          { code: "not_found" }
        )
        // Writes only inside the scope (root is out of scope → 403).
        await expect(scopedA.aiEndpoints.create(base())).rejects.toMatchObject({
          code: "forbidden",
        })
        await expect(
          scopedA.aiEndpoints.move(inA1.id, b.id)
        ).rejects.toMatchObject({ code: "not_found" })
        const created = await scopedA.aiEndpoints.create({
          ...base(),
          folderId: a1.id,
        })
        expect(created.folderId).toBe(a1.id)
        const tree = await scopedA.folders.hierarchy()
        expect(tree.endpoints).toEqual([])
        expect(
          tree.folders[0].children[0].endpoints.map((e) => e.id).sort()
        ).toEqual([inA1.id, created.id].sort())

        // Single grants: `endpointIds`, without the folder.
        const single = as("readonly", makeScope({ endpointIds: [inB.id] }))
        expect(await single.aiEndpoints.get(inB.slug)).toEqual(inB)
        await expect(single.aiEndpoints.get(inA1.id)).rejects.toMatchObject({
          code: "not_found",
        })
        expect((await single.aiEndpoints.list()).data.map((e) => e.id)).toEqual(
          [inB.id]
        )
        const singleTree = await single.folders.hierarchy()
        expect(singleTree.folders.map((f) => f.id)).toEqual([b.id])
        expect(singleTree.folders[0].endpoints.map((e) => e.id)).toEqual([
          inB.id,
        ])
        expect(singleTree.folders[0].tubes).toEqual([])
        const rootGrant = as("readonly", makeScope({ endpointIds: [root.id] }))
        expect(
          (await rootGrant.folders.hierarchy()).endpoints.map((e) => e.id)
        ).toEqual([root.id])
      })

      it("needs read to read and structure:manage to write", async () => {
        const ep = await admin.aiEndpoints.create(base())
        const readonly = as("readonly")
        expect(await readonly.aiEndpoints.get(ep.id)).toEqual(ep)
        expect((await readonly.aiEndpoints.list()).page.total).toBe(1)
        for (const role of ["readonly", "agent"] as const) {
          const s = as(role)
          await expect(s.aiEndpoints.create(base())).rejects.toMatchObject({
            code: "forbidden",
          })
          await expect(
            s.aiEndpoints.update(ep.id, { name: "x" })
          ).rejects.toMatchObject({ code: "forbidden" })
          await expect(s.aiEndpoints.delete(ep.id)).rejects.toMatchObject({
            code: "forbidden",
          })
        }
        const operator = as("operator")
        expect(
          (await operator.aiEndpoints.update(ep.id, { name: "Renamed" })).name
        ).toBe("Renamed")
        // Connection picker for operators: names only.
        expect(await operator.aiConnections.options()).toEqual([
          { id: connectionId, name: "provider", adapter: "openai-compatible" },
        ])
        await expect(readonly.aiConnections.options()).rejects.toMatchObject({
          code: "forbidden",
        })
        await expect(operator.aiConnections.list()).rejects.toMatchObject({
          code: "forbidden",
        })
      })

      it("blocks deleting a connection endpoints use", async () => {
        const ep = await admin.aiEndpoints.create(base())
        await expect(
          admin.aiConnections.delete(connectionId)
        ).rejects.toMatchObject({
          code: "conflict",
          details: { dependents: { endpoint: 1 } },
        })
        await admin.aiEndpoints.delete(ep.id)
        await admin.aiConnections.delete(connectionId)
        expect(await storage.aiConnections.count()).toBe(0)
      })

      it("validates endpointIds of API key scopes", async () => {
        const ep = await admin.aiEndpoints.create(base())
        await expect(
          admin.apiKeys.create({
            id: "bad-scope",
            role: "readonly",
            scope: { endpointIds: ["00000000-0000-4000-8000-000000000009"] },
          })
        ).rejects.toMatchObject({
          code: "validation_error",
          details: [
            { path: "scope.endpointIds.0", message: "Unknown endpoint" },
          ],
        })
        const { key } = await admin.apiKeys.create({
          id: "one-endpoint",
          role: "readonly",
          scope: { endpointIds: [ep.id] },
        })
        expect(key.scope).toEqual({
          folderIds: [],
          tubeIds: [],
          endpointIds: [ep.id],
        })
      })
    }
  )
}
