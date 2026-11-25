import { z } from "zod"

import type { Actor } from "../domain/actor"
import { ConflictError, NotFoundError, ValidationError } from "../domain/errors"
import {
  assertValidJsonSchema,
  validateJsonSchema,
} from "../domain/json-schema"
import {
  RetryPolicyInputSchema,
  type RetryPolicy,
} from "../domain/retry-policy"
import { PageInputSchema, type PageResult } from "../domain/pagination"
import {
  IdSchema,
  ITEM_STATUSES,
  LeaseSecondsSchema,
  MAX_NEXT_TUBES,
  MAX_TUBE_MEMORY_BLOCKS,
  TubeMemoryTextSchema,
  TubeSchema,
  type ItemStatus,
  type Tube,
  type Item,
  type TubeMemoryBlock,
} from "../domain/schemas"
import {
  TUBE_EXPORT_FORMAT,
  TUBE_EXPORT_VERSION,
  TubeExportSchema,
  type ExportedItem,
  type TubeExport,
} from "../domain/tube-export"
import type { Patch, Repositories } from "../storage"

import { createAccessControl } from "./access"
import type { ServiceContext } from "./context"
import { emit, itemEvent, transact, tubeEvent } from "./events"
import { recordHistory } from "./history"

const NameSchema = TubeSchema.shape.name
const DescriptionSchema = z.string().max(2000)
const InstructionsSchema = TubeSchema.shape.instructions.unwrap()
/** JSON Schema object; checked for validity by `assertValidJsonSchema`. */
const SchemaDefinitionSchema = z.record(z.string(), z.unknown())

/** Folder reference; `null` = top level (no folder). */
const FolderRefSchema = IdSchema.nullable()

/** Pipeline hand-off targets (distinct, existing tubes, not the tube itself). */
const NextTubeIdsSchema = z
  .array(IdSchema)
  .max(MAX_NEXT_TUBES)
  .transform((ids) => [...new Set(ids)])

export const CreateTubeInputSchema = z.strictObject({
  /** Containing folder; omit or `null` for a top-level tube. */
  folderId: FolderRefSchema.default(null),
  name: NameSchema,
  description: DescriptionSchema.optional(),
  enabled: z.boolean().default(true),
  /** Optional JSON Schema that item payloads must satisfy. */
  schemaDefinition: SchemaDefinitionSchema.optional(),
  /** Retry overrides (maxAttempts, backoff, delaySeconds, maxDelaySeconds). */
  retryPolicy: RetryPolicyInputSchema.optional(),
  /** Default lease seconds for this tube's claims / heartbeats. */
  leaseSeconds: LeaseSecondsSchema.optional(),
  /** Tubes this stage hands its output to (`complete_item` `next`). */
  nextTubeIds: NextTubeIdsSchema.optional(),
  /** How agents should work this tube (free text / Markdown). */
  instructions: InstructionsSchema.optional(),
})
export type CreateTubeInput = z.input<typeof CreateTubeInputSchema>

export const UpdateTubeInputSchema = z
  .strictObject({
    name: NameSchema.optional(),
    /** `null` clears the description. */
    description: DescriptionSchema.nullable().optional(),
    enabled: z.boolean().optional(),
    /** `null` removes the schema. */
    schemaDefinition: SchemaDefinitionSchema.nullable().optional(),
    /**
     * Replaces the retry overrides as a whole; `null` (or `{}`) clears them
     * so the global defaults apply.
     */
    retryPolicy: RetryPolicyInputSchema.nullable().optional(),
    /** `null` = server default lease. */
    leaseSeconds: LeaseSecondsSchema.nullable().optional(),
    /** Replaces the hand-off targets; `null` or `[]` clears them. */
    nextTubeIds: NextTubeIdsSchema.nullable().optional(),
    /** Replaces the instructions; `null` or `""` clears them. */
    instructions: InstructionsSchema.nullable().optional(),
    /** Moves the tube to another (existing) folder; `null` = top level. */
    folderId: FolderRefSchema.optional(),
  })
  .refine((input) => Object.values(input).some((v) => v !== undefined), {
    message:
      "At least one of name, description, enabled, schemaDefinition, retryPolicy, leaseSeconds, nextTubeIds, instructions, folderId is required",
  })
export type UpdateTubeInput = z.input<typeof UpdateTubeInputSchema>

export const ListTubesInputSchema = PageInputSchema.extend({
  /**
   * Only tubes directly inside this folder; `null` (or "null" in a query
   * string) = top-level tubes; omit for all tubes.
   */
  folderId: z.preprocess(
    (v) => (v === "null" ? null : v),
    FolderRefSchema.optional()
  ),
  /** Only the tube(s) with exactly this name (case-sensitive). */
  name: z.string().min(1).max(200).optional(),
  /** Add `counts` (non-deleted items per status) to each tube. */
  withCounts: z
    .union([z.boolean(), z.enum(["true", "false", "1", "0"])])
    .transform((v) => v === true || v === "true" || v === "1")
    .default(false),
})
export type ListTubesInput = z.input<typeof ListTubesInputSchema>

/** Non-deleted items of a tube per status (`list_tubes { withCounts }`). */
export type TubeCounts = Record<ItemStatus, number>
export type TubeWithCounts = Tube & { counts?: TubeCounts }

/**
 * Copies a tube's settings (description, enabled, schema, retry policy).
 * Omitted `name` → "<name> (copy)"; omitted `folderId` → same folder
 * (`null` = top level). `includeItems` also copies every non-deleted item
 * (payload, metadata, tags, priority, idempotency key) as a fresh `pending`
 * item.
 */
export const CloneTubeInputSchema = z.strictObject({
  name: NameSchema.optional(),
  folderId: FolderRefSchema.optional(),
  includeItems: z.boolean().default(false),
})
export type CloneTubeInput = z.input<typeof CloneTubeInputSchema>

export type CloneTubeResult = { tube: Tube; items: number }

/** Max REST request body of `POST /api/tubes/import` (the dashboard allows 25 MB too). */
export const MAX_TUBE_IMPORT_BYTES = 25 * 1024 * 1024

/** `tubes.export` options. */
export const ExportTubeInputSchema = z.strictObject({
  /** Include every non-deleted item. Default true. */
  includeItems: z
    .union([z.boolean(), z.enum(["true", "false", "1", "0"])])
    .transform((v) => v === true || v === "true" || v === "1")
    .default(true),
})
export type ExportTubeInput = z.input<typeof ExportTubeInputSchema>

/**
 * `tubes.import` body: a tube export document (`data`, see
 * `domain/tube-export.ts`) plus where to put it. Omitted `name` → the
 * exported name; `folderId` defaults to the top level. `includeItems: false`
 * imports only the settings, instructions and memory.
 */
export const ImportTubeInputSchema = z.strictObject({
  data: TubeExportSchema,
  name: NameSchema.optional(),
  folderId: FolderRefSchema.default(null),
  includeItems: z.boolean().default(true),
})
export type ImportTubeInput = z.input<typeof ImportTubeInputSchema>

export type ImportTubeResult = {
  tube: Tube
  items: number
  /** Exported hand-off targets that do not exist here (not linked). */
  skippedNextTubes: { id: string; name: string }[]
}

/** `add_tube_memory` / `update_tube_memory` body. */
export const TubeMemoryInputSchema = z.strictObject({
  text: TubeMemoryTextSchema,
})
export type TubeMemoryInput = z.input<typeof TubeMemoryInputSchema>

/** What an agent needs to know before working a tube. */
export type TubeContext = {
  tubeId: string
  name: string
  instructions: string | null
  memory: TubeMemoryBlock[]
}

export const tubeContext = (tube: Tube): TubeContext => ({
  tubeId: tube.id,
  name: tube.name,
  instructions: tube.instructions ?? null,
  memory: tube.memory ?? [],
})

/** Drops unset fields; an empty policy becomes `undefined` (= defaults). */
function compactRetryPolicy(
  policy: RetryPolicy | null | undefined
): RetryPolicy | undefined {
  if (!policy) return undefined
  const entries = Object.entries(policy).filter(([, v]) => v !== undefined)
  return entries.length > 0
    ? (Object.fromEntries(entries) as RetryPolicy)
    : undefined
}

/** Stored item → export entry (no ids of this instance besides `id`). */
function exportItem(item: Item): ExportedItem {
  return {
    id: item.id,
    status: item.status,
    payload: item.payload,
    ...(item.result !== undefined && { result: item.result }),
    ...(item.lastError && { lastError: item.lastError }),
    metadata: item.metadata,
    tags: item.tags,
    priority: item.priority,
    attempts: item.attempts,
    ...(item.retryAt && { retryAt: item.retryAt }),
    ...(item.idempotencyKey !== undefined && {
      idempotencyKey: item.idempotencyKey,
    }),
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    ...(item.completedAt && { completedAt: item.completedAt }),
  }
}

/** Export entry → new item of `tubeId` (`processing` → `pending`). */
function importedItem(
  entry: ExportedItem,
  tubeId: string,
  id: string,
  ts: string
): Item {
  const status = entry.status === "processing" ? "pending" : entry.status
  const createdAt = entry.createdAt ?? ts
  return {
    id,
    tubeId,
    status,
    payload: entry.payload,
    ...(entry.result !== undefined && { result: entry.result }),
    ...(entry.lastError && { lastError: entry.lastError }),
    metadata: entry.metadata,
    tags: [...new Set(entry.tags)],
    priority: entry.priority,
    assignedAgent: null,
    leaseExpiresAt: null,
    attempts: entry.attempts,
    ...(status === "retry" && entry.retryAt && { retryAt: entry.retryAt }),
    ...(entry.idempotencyKey !== undefined && {
      idempotencyKey: entry.idempotencyKey,
    }),
    createdAt,
    updatedAt: entry.updatedAt ?? createdAt,
    ...(entry.completedAt &&
      status === "completed" && { completedAt: entry.completedAt }),
  }
}

/** Payloads match the schema; idempotency keys are unique. */
function assertImportItems(
  schema: Record<string, unknown> | undefined,
  entries: ExportedItem[]
) {
  const keys = new Set<string>()
  for (const [index, entry] of entries.entries()) {
    if (schema) {
      const issues = validateJsonSchema(schema, entry.payload)
      if (issues.length > 0) {
        throw new ValidationError(
          `Item ${index + 1} does not match the tube schema`,
          issues.map((i) => ({
            ...i,
            path: `items[${index}].payload${i.path}`,
          }))
        )
      }
    }
    if (entry.idempotencyKey !== undefined) {
      if (keys.has(entry.idempotencyKey)) {
        throw new ValidationError(
          `Item ${index + 1} repeats idempotency key "${entry.idempotencyKey}"`,
          { index, idempotencyKey: entry.idempotencyKey }
        )
      }
      keys.add(entry.idempotencyKey)
    }
  }
}

export type TubeService = ReturnType<typeof createTubeService>

/**
 * Tube use cases (create / configure / move / delete). Inputs are `unknown`
 * and validated here, so REST, MCP and the dashboard share the same rules.
 */
export function createTubeService(ctx: ServiceContext, actor: Actor) {
  const { storage } = ctx
  const now = () => ctx.clock.now().toISOString()
  const ac = createAccessControl(ctx, actor)

  async function requireTube(repos: Repositories, id: string): Promise<Tube> {
    const tube = await repos.tubes.get(id)
    if (!tube) throw new NotFoundError("Tube", id)
    return tube
  }

  /** Every hand-off target must exist and be in scope (and not be `self`). */
  async function assertNextTubes(
    repos: Repositories,
    ids: string[],
    self?: string
  ) {
    const scope = await ac.view(repos)
    for (const id of ids) {
      if (id === self) {
        throw new ValidationError("A tube cannot hand off to itself", {
          nextTubeIds: ids,
        })
      }
      ac.assertTube(scope, await requireTube(repos, id))
    }
  }

  async function requireFolder(repos: Repositories, id: string | null) {
    if (id === null) return null
    const folder = await repos.folders.get(id)
    if (!folder) throw new NotFoundError("Folder", id)
    return folder
  }

  /** Non-deleted items of a tube per status (one count query per status). */
  async function countsOf(tubeId: string): Promise<TubeCounts> {
    const counts = await Promise.all(
      ITEM_STATUSES.map((status) => storage.items.count({ tubeId, status }))
    )
    return Object.fromEntries(
      ITEM_STATUSES.map((status, i) => [status, counts[i]])
    ) as TubeCounts
  }

  function findBlock(memory: TubeMemoryBlock[], memoryId: string) {
    const block = memory.find((b) => b.id === memoryId)
    if (!block) throw new NotFoundError("Memory block", memoryId)
    return block
  }

  /** Read-modify-write of `Tube.memory` in one transaction. */
  async function changeMemory(
    id: string,
    fn: (
      memory: TubeMemoryBlock[],
      ts: string
    ) => { memory: TubeMemoryBlock[]; block: TubeMemoryBlock }
  ): Promise<TubeMemoryBlock> {
    IdSchema.parse(id)
    ac.require("items:process")
    return transact(ctx, async (repos) => {
      const tube = await requireTube(repos, id)
      ac.assertTube(await ac.view(repos), tube)
      const ts = now()
      const { memory, block } = fn(tube.memory ?? [], ts)
      const updated = await repos.tubes.update(id, {
        memory: memory.length > 0 ? memory : undefined,
        updatedAt: ts,
      })
      if (!updated) throw new NotFoundError("Tube", id)
      emit(ctx, tubeEvent(actor, "tube.updated", updated, ts))
      return block
    })
  }

  const service = {
    async list(input: unknown = {}): Promise<PageResult<TubeWithCounts>> {
      const { offset, limit, folderId, name, withCounts } =
        ListTubesInputSchema.parse(input)
      ac.require("read")
      const page = await listPage()
      if (!withCounts) return page
      return {
        ...page,
        data: await Promise.all(
          page.data.map(async (tube) => ({
            ...tube,
            counts: await countsOf(tube.id),
          }))
        ),
      }

      async function listPage(): Promise<PageResult<Tube>> {
        if (ac.restricted || name !== undefined) {
          const scope = ac.restricted ? await ac.view() : undefined
          if (folderId && scope && !scope.canSeeFolder(folderId)) {
            throw new NotFoundError("Folder", folderId)
          }
          const visible = (await storage.tubes.list({ folderId })).filter(
            (t) =>
              (name === undefined || t.name === name) &&
              (!scope || scope.canAccessTube(t))
          )
          return {
            data: visible.slice(offset, offset + limit),
            page: { offset, limit, total: visible.length },
          }
        }
        const [data, total] = await Promise.all([
          storage.tubes.list({ folderId, offset, limit }),
          storage.tubes.count({ folderId }),
        ])
        return { data, page: { offset, limit, total } }
      }
    },

    async get(id: string): Promise<Tube> {
      ac.require("read")
      const tube = await requireTube(storage, id)
      ac.assertTube(await ac.view(), tube)
      return tube
    },

    async create(input: unknown): Promise<Tube> {
      const {
        folderId,
        name,
        description,
        enabled,
        schemaDefinition,
        retryPolicy: retryInput,
        leaseSeconds,
        nextTubeIds,
        instructions,
      } = CreateTubeInputSchema.parse(input)
      const retryPolicy = compactRetryPolicy(retryInput)
      if (schemaDefinition) assertValidJsonSchema(schemaDefinition)
      ac.require("structure:manage")
      return transact(ctx, async (repos) => {
        await requireFolder(repos, folderId)
        ac.assertFolderWritable(await ac.view(repos), folderId)
        if (nextTubeIds?.length) await assertNextTubes(repos, nextTubeIds)
        const ts = now()
        const tube = await repos.tubes.create({
          id: ctx.newId(),
          folderId,
          name,
          ...(description !== undefined && { description }),
          enabled,
          ...(schemaDefinition !== undefined && { schemaDefinition }),
          ...(retryPolicy && { retryPolicy }),
          ...(leaseSeconds !== undefined && { leaseSeconds }),
          ...(nextTubeIds?.length && { nextTubeIds }),
          ...(instructions?.trim() && { instructions }),
          createdAt: ts,
          updatedAt: ts,
        })
        emit(ctx, tubeEvent(actor, "tube.created", tube, ts))
        return tube
      })
    },

    /** Rename / describe / enable / set schema / move (via `folderId`). */
    async update(id: string, input: unknown): Promise<Tube> {
      const {
        name,
        description,
        enabled,
        schemaDefinition,
        retryPolicy,
        leaseSeconds,
        nextTubeIds,
        instructions,
        folderId,
      } = UpdateTubeInputSchema.parse(input)
      if (schemaDefinition) assertValidJsonSchema(schemaDefinition)
      ac.require("structure:manage")
      return transact(ctx, async (repos) => {
        const tube = await requireTube(repos, id)
        const scope = await ac.view(repos)
        ac.assertTube(scope, tube)
        const patch: Patch<Tube> = { updatedAt: now() }
        if (name !== undefined) patch.name = name
        if (description !== undefined) {
          patch.description = description ?? undefined // null clears
        }
        if (enabled !== undefined) patch.enabled = enabled
        if (schemaDefinition !== undefined) {
          patch.schemaDefinition = schemaDefinition ?? undefined // null clears
        }
        if (retryPolicy !== undefined) {
          patch.retryPolicy = compactRetryPolicy(retryPolicy) // null/{} clears
        }
        if (leaseSeconds !== undefined) {
          patch.leaseSeconds = leaseSeconds ?? undefined // null clears
        }
        if (nextTubeIds !== undefined) {
          if (nextTubeIds?.length) await assertNextTubes(repos, nextTubeIds, id)
          patch.nextTubeIds = nextTubeIds?.length ? nextTubeIds : undefined
        }
        if (instructions !== undefined) {
          patch.instructions = instructions?.trim() ? instructions : undefined
        }
        if (folderId !== undefined && folderId !== tube.folderId) {
          await requireFolder(repos, folderId)
          ac.assertFolderWritable(scope, folderId)
          patch.folderId = folderId
        }
        const updated = await repos.tubes.update(id, patch)
        if (!updated) throw new NotFoundError("Tube", id)
        emit(ctx, tubeEvent(actor, "tube.updated", updated, updated.updatedAt))
        return updated
      })
    },

    /**
     * New tube with the settings of `id` (see `CloneTubeInputSchema`), plus
     * optionally its items — all in one transaction. Copied items get a
     * `created` history event noting their source item.
     */
    async clone(id: string, input: unknown = {}): Promise<CloneTubeResult> {
      IdSchema.parse(id)
      const { name, folderId, includeItems } = CloneTubeInputSchema.parse(input)
      ac.require("structure:manage")
      if (includeItems) ac.require("items:push")
      return transact(ctx, async (repos) => {
        const source = await requireTube(repos, id)
        const scope = await ac.view(repos)
        ac.assertTube(scope, source)
        const targetFolderId =
          folderId === undefined ? source.folderId : folderId
        await requireFolder(repos, targetFolderId)
        ac.assertFolderWritable(scope, targetFolderId)
        const ts = now()
        const tube = await repos.tubes.create({
          id: ctx.newId(),
          folderId: targetFolderId,
          name: name ?? `${source.name} (copy)`.slice(0, 200),
          ...(source.description !== undefined && {
            description: source.description,
          }),
          enabled: source.enabled,
          ...(source.schemaDefinition !== undefined && {
            schemaDefinition: source.schemaDefinition,
          }),
          ...(source.retryPolicy && { retryPolicy: source.retryPolicy }),
          ...(source.leaseSeconds !== undefined && {
            leaseSeconds: source.leaseSeconds,
          }),
          ...(source.nextTubeIds?.length && {
            nextTubeIds: source.nextTubeIds,
          }),
          ...(source.instructions !== undefined && {
            instructions: source.instructions,
          }),
          ...(source.memory?.length && {
            memory: source.memory.map((block) => ({
              ...block,
              id: ctx.newId(),
            })),
          }),
          createdAt: ts,
          updatedAt: ts,
        })
        emit(ctx, tubeEvent(actor, "tube.created", tube, ts))

        let items = 0
        if (includeItems) {
          for (const original of await repos.items.list({ tubeId: id })) {
            const item = await repos.items.create({
              id: ctx.newId(),
              tubeId: tube.id,
              status: "pending",
              payload: original.payload,
              metadata: original.metadata,
              tags: original.tags,
              priority: original.priority,
              assignedAgent: null,
              leaseExpiresAt: null,
              attempts: 0,
              ...(original.idempotencyKey !== undefined && {
                idempotencyKey: original.idempotencyKey,
              }),
              createdAt: ts,
              updatedAt: ts,
            })
            await recordHistory(ctx, repos, actor, {
              itemId: item.id,
              action: "created",
              oldValue: { clonedFrom: original.id },
              newValue: item,
              at: ts,
            })
            emit(ctx, itemEvent(actor, "created", null, item))
            items++
          }
        }
        return { tube, items }
      })
    },

    /**
     * Portable snapshot of a tube: settings, instructions, memory and (by
     * default) every non-deleted item with its state. Needs `read`.
     */
    async export(id: string, input: unknown = {}): Promise<TubeExport> {
      IdSchema.parse(id)
      const { includeItems } = ExportTubeInputSchema.parse(input)
      const tube = await service.get(id)
      const scope = await ac.view()
      const nextTubes = await Promise.all(
        (tube.nextTubeIds ?? []).map(async (nextId) => {
          const next = await storage.tubes.get(nextId)
          // Names of tubes outside the caller's scope are not revealed.
          const name = next && scope.canAccessTube(next) ? next.name : ""
          return { id: nextId, name }
        })
      )
      const items = includeItems
        ? (await storage.items.list({ tubeId: id })).map(exportItem)
        : null
      return {
        format: TUBE_EXPORT_FORMAT,
        version: TUBE_EXPORT_VERSION,
        exportedAt: now(),
        tube: {
          id: tube.id,
          name: tube.name,
          ...(tube.description !== undefined && {
            description: tube.description,
          }),
          enabled: tube.enabled,
          ...(tube.schemaDefinition !== undefined && {
            schemaDefinition: tube.schemaDefinition,
          }),
          ...(tube.retryPolicy && { retryPolicy: tube.retryPolicy }),
          ...(tube.leaseSeconds !== undefined && {
            leaseSeconds: tube.leaseSeconds,
          }),
          ...(tube.instructions !== undefined && {
            instructions: tube.instructions,
          }),
          memory: (tube.memory ?? []).map(({ text, createdAt, updatedAt }) => ({
            text,
            createdAt,
            updatedAt,
          })),
          nextTubes,
        },
        items,
      }
    },

    /**
     * Creates a new tube from an export document (see
     * `ImportTubeInputSchema`), in one transaction. Items keep their status,
     * result, last error, attempts and timestamps; `processing` items come
     * back as `pending` (leases are not carried over). Every payload is
     * checked against the imported schema and idempotency keys must be
     * unique. Each item gets a `created` history event noting its source id.
     */
    async import(input: unknown): Promise<ImportTubeResult> {
      const parsed = ImportTubeInputSchema.parse(input)
      const { data, folderId } = parsed
      const source = data.tube
      const entries = parsed.includeItems ? (data.items ?? []) : []
      if (source.schemaDefinition)
        assertValidJsonSchema(source.schemaDefinition)
      assertImportItems(source.schemaDefinition, entries)
      ac.require("structure:manage")
      if (entries.length > 0) ac.require("items:push")

      return transact(ctx, async (repos) => {
        await requireFolder(repos, folderId)
        const scope = await ac.view(repos)
        ac.assertFolderWritable(scope, folderId)

        const nextTubeIds: string[] = []
        const skippedNextTubes: ImportTubeResult["skippedNextTubes"] = []
        for (const next of source.nextTubes) {
          const target = await repos.tubes.get(next.id)
          if (target && scope.canAccessTube(target)) nextTubeIds.push(next.id)
          else skippedNextTubes.push(next)
        }

        const ts = now()
        const retryPolicy = compactRetryPolicy(source.retryPolicy)
        const tube = await repos.tubes.create({
          id: ctx.newId(),
          folderId,
          name: parsed.name ?? source.name,
          ...(source.description !== undefined && {
            description: source.description,
          }),
          enabled: source.enabled,
          ...(source.schemaDefinition !== undefined && {
            schemaDefinition: source.schemaDefinition,
          }),
          ...(retryPolicy && { retryPolicy }),
          ...(source.leaseSeconds !== undefined && {
            leaseSeconds: source.leaseSeconds,
          }),
          ...(nextTubeIds.length > 0 && { nextTubeIds }),
          ...(source.instructions?.trim() && {
            instructions: source.instructions,
          }),
          ...(source.memory.length > 0 && {
            memory: source.memory.map((block) => ({
              id: ctx.newId(),
              text: block.text,
              createdAt: block.createdAt ?? ts,
              updatedAt: block.updatedAt ?? block.createdAt ?? ts,
            })),
          }),
          createdAt: ts,
          updatedAt: ts,
        })
        emit(ctx, tubeEvent(actor, "tube.created", tube, ts))

        for (const entry of entries) {
          const item = await repos.items.create(
            importedItem(entry, tube.id, ctx.newId(), ts)
          )
          await recordHistory(ctx, repos, actor, {
            itemId: item.id,
            action: "created",
            oldValue: entry.id
              ? { importedFrom: entry.id }
              : { imported: true },
            newValue: item,
            at: ts,
          })
          emit(ctx, itemEvent(actor, "created", null, item))
        }
        return { tube, items: entries.length, skippedNextTubes }
      })
    },

    /** Instructions and memory of a tube (needs `read`). */
    async context(id: string): Promise<TubeContext> {
      return tubeContext(await service.get(id))
    },

    /** Appends a memory block (needs `items:process`). */
    async addMemory(id: string, input: unknown): Promise<TubeMemoryBlock> {
      const { text } = TubeMemoryInputSchema.parse(input)
      return changeMemory(id, (memory, ts) => {
        if (memory.length >= MAX_TUBE_MEMORY_BLOCKS) {
          throw new ConflictError(
            `Tube memory is full (${MAX_TUBE_MEMORY_BLOCKS} blocks): update or delete a block first`,
            { limit: MAX_TUBE_MEMORY_BLOCKS }
          )
        }
        const block = { id: ctx.newId(), text, createdAt: ts, updatedAt: ts }
        return { memory: [...memory, block], block }
      })
    },

    /** Replaces the text of one memory block (needs `items:process`). */
    async updateMemory(
      id: string,
      memoryId: string,
      input: unknown
    ): Promise<TubeMemoryBlock> {
      IdSchema.parse(memoryId)
      const { text } = TubeMemoryInputSchema.parse(input)
      return changeMemory(id, (memory, ts) => {
        const old = findBlock(memory, memoryId)
        const block = { ...old, text, updatedAt: ts }
        return {
          memory: memory.map((b) => (b.id === memoryId ? block : b)),
          block,
        }
      })
    },

    /** Removes one memory block (needs `items:process`). */
    async deleteMemory(id: string, memoryId: string): Promise<TubeMemoryBlock> {
      IdSchema.parse(memoryId)
      return changeMemory(id, (memory) => {
        const block = findBlock(memory, memoryId)
        return { memory: memory.filter((b) => b.id !== memoryId), block }
      })
    },

    /** Moves the tube into another folder, or top level with `null` (shorthand for `update({folderId})`). */
    async move(id: string, folderId: unknown): Promise<Tube> {
      return service.update(id, { folderId })
    },

    /**
     * Deletes a tube that holds no (non-deleted) items. With `force: true`
     * the tube is deleted together with all of its items, in one atomic
     * write. Returns how many non-deleted items went with it.
     */
    async delete(
      id: string,
      options?: { force?: boolean }
    ): Promise<{ deletedItems: number }> {
      ac.require("structure:manage")
      return transact(ctx, async (repos) => {
        const tube = await requireTube(repos, id)
        ac.assertTube(await ac.view(repos), tube)
        const items = await repos.items.count({ tubeId: id })
        if (items > 0 && !options?.force) {
          throw new ConflictError(
            `Tube "${id}" is not empty (${items} item(s))`,
            { items }
          )
        }
        // Remaining items (soft-deleted tombstones, or everything when forced)
        // are purged with the tube.
        const tombstones = await repos.items.list({
          tubeId: id,
          includeDeleted: true,
        })
        for (const item of tombstones) await repos.items.delete(item.id)
        await repos.tubes.delete(id)
        emit(ctx, tubeEvent(actor, "tube.deleted", tube, now()))
        return { deletedItems: items }
      })
    },
  }
  return service
}
