import { randomBytes } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import {
  isScopeEmpty,
  makeScope,
  scopeLeafIds,
  type AccessScope,
} from "../domain/access"
import { ConflictError } from "../domain/errors"
import { LEAF_KINDS } from "../domain/leaf-kinds"
import { EventBus } from "../events/bus"
import type { DomainEvent } from "../events/types"
import type { Storage } from "../storage"
import { createJsonStorage } from "../storage/json/json-storage"
import {
  connectMongo,
  createMongoStorage,
} from "../storage/mongo/mongo-storage"
import { createSqliteStorage } from "../storage/sqlite/sqlite-storage"

import { buildScopeView, loadScopeInput } from "./access"
import { createServiceContext, createServices } from "./index"
import { countFolderLeaves, LEAF_KIND_OPS, listAllLeaves } from "./leaves"

/**
 * The folder ↔ leaf-kind plumbing (ticket ai-endpoints/01) on every storage
 * driver. MongoDB runs when `MONGODB_TEST_URI` is set.
 */
const MONGO_URI = process.env.MONGODB_TEST_URI?.trim()

type Driver = {
  name: string
  skip?: boolean
  open(): Promise<{ storage: Storage; dispose(): Promise<void> }>
}

const drivers: Driver[] = [
  {
    name: "json",
    async open() {
      const dir = await mkdtemp(path.join(tmpdir(), "mcpocket-leaves-"))
      const storage = await createJsonStorage({ dataDir: dir })
      return {
        storage,
        dispose: async () => {
          await storage.close()
          await rm(dir, { recursive: true, force: true })
        },
      }
    },
  },
  {
    name: "sqlite",
    async open() {
      const dir = await mkdtemp(path.join(tmpdir(), "mcpocket-leaves-"))
      const storage = await createSqliteStorage({
        file: path.join(dir, "test.db"),
      })
      return {
        storage,
        dispose: async () => {
          await storage.close()
          await rm(dir, { recursive: true, force: true })
        },
      }
    },
  },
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

describe("access scope helpers", () => {
  it("builds complete scopes and reads leaf ids per kind", () => {
    const scope = makeScope({ tubeIds: ["t"] })
    expect(scope).toEqual({ folderIds: [], tubeIds: ["t"], endpointIds: [] })
    expect(scopeLeafIds(scope, "tube")).toEqual(["t"])
    expect(isScopeEmpty(scope)).toBe(false)
    expect(isScopeEmpty(makeScope())).toBe(true)
  })
})

for (const driver of drivers) {
  describe.skipIf(driver.skip)(
    `folder leaves on ${driver.name}`,
    { timeout: 30_000 },
    () => {
      let storage: Storage
      let dispose: () => Promise<void>
      let events: DomainEvent[]
      let admin: ReturnType<typeof createServices>
      const as = (scope: AccessScope) =>
        createServices(createServiceContext(storage), {
          kind: "api_key",
          id: "k",
          access: { role: "operator", scope },
        })

      beforeEach(async () => {
        ;({ storage, dispose } = await driver.open())
        events = []
        const bus = new EventBus()
        bus.subscribe((e) => void events.push(e))
        admin = createServices(createServiceContext(storage, { events: bus }), {
          kind: "system",
          id: "test",
        })
      })
      afterEach(() => dispose())

      it("lists, counts and attaches leaves of every kind", async () => {
        const a = await admin.folders.create({ name: "A" })
        const b = await admin.folders.create({ name: "B", parentId: a.id })
        const tA = await admin.tubes.create({ folderId: a.id, name: "tA" })
        const tB = await admin.tubes.create({ folderId: b.id, name: "tB" })
        const root = await admin.tubes.create({ name: "root" })

        const all = await listAllLeaves(storage)
        expect(Object.keys(all).sort()).toEqual([...LEAF_KINDS].sort())
        expect(all.tube.map((t) => t.id).sort()).toEqual(
          [tA.id, tB.id, root.id].sort()
        )
        expect(await countFolderLeaves(storage, a.id)).toEqual({
          tube: 1,
          endpoint: 0,
        })
        expect(
          (await LEAF_KIND_OPS.tube.list(storage, null)).map((t) => t.id)
        ).toEqual([root.id])

        const h = await admin.folders.hierarchy()
        expect(h.tubes.map((t) => t.id)).toEqual([root.id])
        expect(h.folders).toHaveLength(1)
        expect(h.folders[0].tubes.map((t) => t.id)).toEqual([tA.id])
        expect(h.folders[0].children[0].tubes.map((t) => t.id)).toEqual([tB.id])
      })

      it("rejects deleting a folder holding leaves, then cascades", async () => {
        const a = await admin.folders.create({ name: "A" })
        const b = await admin.folders.create({ name: "B", parentId: a.id })
        const t = await admin.tubes.create({ folderId: b.id, name: "t" })
        await admin.items.push(t.id, { payload: { n: 1 } })

        const err = await admin.folders.delete(b.id).catch((e) => e)
        expect(err).toBeInstanceOf(ConflictError)
        expect(err.message).toBe(
          `Folder "${b.id}" is not empty (0 subfolder(s), 1 tube(s))`
        )
        expect(err.details).toEqual({ subfolders: 0, tubes: 1, endpoints: 0 })

        events.length = 0
        await admin.folders.delete(a.id, { recursive: true })
        expect(await storage.folders.count()).toBe(0)
        expect(await storage.tubes.count()).toBe(0)
        expect(await storage.items.count({ includeDeleted: true })).toBe(0)
        expect(events.map((e) => e.type)).toEqual([
          "tube.deleted",
          "folder.deleted",
          "folder.deleted",
        ])
      })

      it("resolves scope per leaf kind: inheritance and single grants", async () => {
        const a = await admin.folders.create({ name: "A" })
        const a1 = await admin.folders.create({ name: "A1", parentId: a.id })
        const b = await admin.folders.create({ name: "B" })
        const tA1 = await admin.tubes.create({ folderId: a1.id, name: "tA1" })
        const tB = await admin.tubes.create({ folderId: b.id, name: "tB" })

        const input = await loadScopeInput(storage)
        const byFolder = buildScopeView(
          { role: "operator", scope: makeScope({ folderIds: [a.id] }) },
          input
        )
        expect(byFolder.canAccessLeaf("tube", tA1)).toBe(true)
        expect(byFolder.canAccessLeaf("tube", tB)).toBe(false)

        const single = buildScopeView(
          { role: "operator", scope: makeScope({ tubeIds: [tA1.id] }) },
          input
        )
        expect(single.canAccessLeaf("tube", tA1)).toBe(true)
        expect(single.canSeeFolder(a.id)).toBe(true) // ancestor of the leaf
        expect(single.canAccessFolder(a1.id)).toBe(false)

        const h = await as(makeScope({ tubeIds: [tA1.id] })).folders.hierarchy()
        expect(h.folders.map((f) => f.id)).toEqual([a.id])
        expect(h.folders[0].tubes).toEqual([])
        expect(h.folders[0].children[0].tubes.map((t) => t.id)).toEqual([
          tA1.id,
        ])
      })
    }
  )
}
