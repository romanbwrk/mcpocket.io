import { isDeepStrictEqual } from "node:util"

import { z } from "zod"

import type { Actor } from "../domain/actor"
import { endpointFormats } from "../domain/ai-endpoint-format"
import { ConflictError, NotFoundError, ValidationError } from "../domain/errors"
import { assertValidJsonSchema } from "../domain/json-schema"
import { PageInputSchema, type PageResult } from "../domain/pagination"
import {
  AiEndpointFormatSchema,
  AiEndpointSchema,
  AiEndpointSlugSchema,
  AiGenerationParamsSchema,
  AiPricingSchema,
  IdSchema,
  isUuidRef,
  MAX_AI_ENDPOINT_SLUG,
  MAX_AI_SYSTEM_PROMPT,
  type AiEndpoint,
  type AiGenerationParams,
} from "../domain/schemas"
import type { Patch, Repositories } from "../storage"

import { createAccessControl, type ScopeView } from "./access"
import {
  auditEndpoint,
  deleteEndpointCascade,
  endpointAuditSnapshot,
} from "./ai-endpoint-records"
import type { ServiceContext } from "./context"
import { emit, endpointEvent, transact } from "./events"

const NameSchema = AiEndpointSchema.shape.name
const DescriptionSchema = z.string().max(2000)
const SystemPromptSchema = z.string().max(MAX_AI_SYSTEM_PROMPT)
const ModelSchema = AiEndpointSchema.shape.model
/** JSON Schema object; checked for validity by `assertValidJsonSchema`. */
const JsonSchemaObject = z.record(z.string(), z.unknown())
/** Folder reference; `null` = top level (no folder). */
const FolderRefSchema = IdSchema.nullable()

/** Generation parameters; `stop` may also be a single string. */
const ParamsInputSchema = AiGenerationParamsSchema.extend({
  stop: z.preprocess(
    (v) => (typeof v === "string" ? [v] : v),
    AiGenerationParamsSchema.shape.stop
  ),
})

export const CreateAiEndpointInputSchema = z.strictObject({
  /** Containing folder; omit or `null` for a top-level endpoint. */
  folderId: FolderRefSchema.default(null),
  name: NameSchema,
  /** Omit to derive one from the name (made unique with `-2`, `-3`, …). */
  slug: AiEndpointSlugSchema.optional(),
  description: DescriptionSchema.optional(),
  systemPrompt: SystemPromptSchema.default(""),
  connectionId: IdSchema,
  model: ModelSchema,
  params: ParamsInputSchema.optional(),
  /** `text` (a string) or `json` (default). */
  inputFormat: AiEndpointFormatSchema.optional(),
  /** `text` or `json`; default `json` with an output schema, else `text`. */
  outputFormat: AiEndpointFormatSchema.optional(),
  /** Input format `json` only. */
  inputSchema: JsonSchemaObject.optional(),
  /** Output format `json` only. */
  outputSchema: JsonSchemaObject.optional(),
  pricing: AiPricingSchema.optional(),
})
export type CreateAiEndpointInput = z.input<typeof CreateAiEndpointInputSchema>

export const UpdateAiEndpointInputSchema = z
  .strictObject({
    name: NameSchema.optional(),
    slug: AiEndpointSlugSchema.optional(),
    /** `null` clears it. */
    description: DescriptionSchema.nullable().optional(),
    systemPrompt: SystemPromptSchema.optional(),
    connectionId: IdSchema.optional(),
    model: ModelSchema.optional(),
    /** Replaces all parameters; `null` or `{}` clears them. */
    params: ParamsInputSchema.nullable().optional(),
    inputFormat: AiEndpointFormatSchema.optional(),
    outputFormat: AiEndpointFormatSchema.optional(),
    /** `null` removes the schema. */
    inputSchema: JsonSchemaObject.nullable().optional(),
    /** `null` removes the schema. */
    outputSchema: JsonSchemaObject.nullable().optional(),
    /** `null` removes the pricing. */
    pricing: AiPricingSchema.nullable().optional(),
    /** Moves the endpoint to another (existing) folder; `null` = top level. */
    folderId: FolderRefSchema.optional(),
  })
  .refine((input) => Object.values(input).some((v) => v !== undefined), {
    message:
      "At least one of name, slug, description, systemPrompt, connectionId, model, params, inputFormat, outputFormat, inputSchema, outputSchema, pricing, folderId is required",
  })
export type UpdateAiEndpointInput = z.input<typeof UpdateAiEndpointInputSchema>

export const ListAiEndpointsInputSchema = PageInputSchema.extend({
  /**
   * Only endpoints directly inside this folder; `null` (or "null" in a
   * query string) = top-level endpoints; omit for all.
   */
  folderId: z.preprocess(
    (v) => (v === "null" ? null : v),
    FolderRefSchema.optional()
  ),
  /** Only endpoints using this provider connection. */
  connectionId: IdSchema.optional(),
})
export type ListAiEndpointsInput = z.input<typeof ListAiEndpointsInputSchema>

/** Slug derived from a name: `"Summarize Ticket!"` → `summarize-ticket`. */
export function slugify(name: string): string {
  const base = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, MAX_AI_ENDPOINT_SLUG - 10)
    .replace(/^-+|-+$/g, "")
  if (!base) return "endpoint"
  return isUuidRef(base) ? `endpoint-${base}` : base
}

/** Drops unset fields; empty params become `undefined` (= provider defaults). */
function compactParams(
  params: AiGenerationParams | null | undefined
): AiGenerationParams | undefined {
  if (!params) return undefined
  const entries = Object.entries(params).filter(([, v]) => v !== undefined)
  return entries.length > 0
    ? (Object.fromEntries(entries) as AiGenerationParams)
    : undefined
}

function assertSchemas(input: {
  inputSchema?: Record<string, unknown> | null
  outputSchema?: Record<string, unknown> | null
}) {
  if (input.inputSchema) assertValidJsonSchema(input.inputSchema, "inputSchema")
  if (input.outputSchema) {
    assertValidJsonSchema(input.outputSchema, "outputSchema")
  }
}

/**
 * A JSON Schema needs the `json` format on its side: `text` input / output
 * cannot be described by one (400 on the schema field).
 */
function assertFormatsAllowSchemas(
  endpoint: Pick<
    AiEndpoint,
    "inputFormat" | "outputFormat" | "inputSchema" | "outputSchema"
  >
) {
  const formats = endpointFormats(endpoint)
  const issues: { path: string; message: string }[] = []
  if (formats.input === "text" && endpoint.inputSchema) {
    issues.push({
      path: "inputSchema",
      message:
        "An input schema needs input format json (remove the schema or switch the format)",
    })
  }
  if (formats.output === "text" && endpoint.outputSchema) {
    issues.push({
      path: "outputSchema",
      message:
        "An output schema needs output format json (remove the schema or switch the format)",
    })
  }
  if (issues.length > 0) {
    throw new ValidationError(issues.map((i) => i.message).join("; "), issues)
  }
}

/**
 * The endpoint with its effective formats filled in (endpoints stored before
 * formats existed have none), so every reader sees both.
 */
function withFormats(endpoint: AiEndpoint): AiEndpoint {
  if (endpoint.inputFormat && endpoint.outputFormat) return endpoint
  const formats = endpointFormats(endpoint)
  return {
    ...endpoint,
    inputFormat: formats.input,
    outputFormat: formats.output,
  }
}

export type AiEndpointService = ReturnType<typeof createAiEndpointService>

/**
 * AI endpoint use cases (ai-endpoints/03): create / configure / move /
 * delete, list and get by id or slug. Endpoints are folder leaves (kind
 * `endpoint`): reading needs `read`, writing `structure:manage`, and API key
 * scopes apply exactly like for tubes (folder subtrees + `endpointIds`;
 * out-of-scope endpoints are 404). Every change emits an `endpoint.*` event
 * and writes an `ai_endpoint.*` audit event.
 */
export function createAiEndpointService(ctx: ServiceContext, actor: Actor) {
  const { storage } = ctx
  const now = () => ctx.clock.now().toISOString()
  const ac = createAccessControl(ctx, actor)

  /** By id (UUID) or slug; `null` when neither matches. */
  async function find(
    repos: Pick<Repositories, "aiEndpoints">,
    ref: string
  ): Promise<AiEndpoint | null> {
    if (typeof ref !== "string" || ref.length === 0) return null
    if (isUuidRef(ref)) return repos.aiEndpoints.get(ref.toLowerCase())
    if (!AiEndpointSlugSchema.safeParse(ref).success) return null
    return repos.aiEndpoints.findBySlug(ref)
  }

  /** Existing endpoint in scope, else 404 (out-of-scope ones are not revealed). */
  async function requireEndpoint(
    repos: Repositories,
    ref: string,
    scope: ScopeView
  ): Promise<AiEndpoint> {
    const endpoint = await find(repos, ref)
    if (!endpoint) throw new NotFoundError("Endpoint", String(ref))
    if (!scope.canAccessLeaf("endpoint", endpoint)) {
      throw new NotFoundError("Endpoint", String(ref))
    }
    return endpoint
  }

  async function requireFolder(repos: Repositories, id: string | null) {
    if (id === null) return
    if (!(await repos.folders.get(id))) throw new NotFoundError("Folder", id)
  }

  async function assertConnection(repos: Repositories, id: string) {
    if (!(await repos.aiConnections.get(id))) {
      throw new ValidationError(`Unknown AI connection "${id}"`, [
        { path: "connectionId", message: "Unknown AI connection" },
      ])
    }
  }

  async function assertSlugFree(
    repos: Repositories,
    slug: string,
    exceptId?: string
  ) {
    const clash = await repos.aiEndpoints.findBySlug(slug)
    if (clash && clash.id !== exceptId) {
      throw new ConflictError(`The slug "${slug}" is already in use`, {
        slug,
      })
    }
  }

  /** `base`, else `base-2`, `base-3`, … (the first one not taken). */
  async function uniqueSlug(repos: Repositories, base: string) {
    let slug = base
    for (let n = 2; await repos.aiEndpoints.findBySlug(slug); n++) {
      slug = `${base}-${n}`
    }
    return slug
  }

  const service = {
    async list(input: unknown = {}): Promise<PageResult<AiEndpoint>> {
      const { offset, limit, folderId, connectionId } =
        ListAiEndpointsInputSchema.parse(input)
      ac.require("read")
      const query = { folderId, connectionId }
      if (ac.restricted) {
        const scope = await ac.view()
        if (folderId && !scope.canSeeFolder(folderId)) {
          throw new NotFoundError("Folder", folderId)
        }
        const visible = (await storage.aiEndpoints.list(query)).filter((e) =>
          scope.canAccessLeaf("endpoint", e)
        )
        return {
          data: visible.slice(offset, offset + limit).map(withFormats),
          page: { offset, limit, total: visible.length },
        }
      }
      const [data, total] = await Promise.all([
        storage.aiEndpoints.list({ ...query, offset, limit }),
        storage.aiEndpoints.count(query),
      ])
      return { data: data.map(withFormats), page: { offset, limit, total } }
    },

    /** By id or slug. */
    async get(ref: string): Promise<AiEndpoint> {
      ac.require("read")
      return withFormats(await requireEndpoint(storage, ref, await ac.view()))
    },

    async create(input: unknown): Promise<AiEndpoint> {
      const parsed = CreateAiEndpointInputSchema.parse(input)
      assertSchemas(parsed)
      // Stored explicitly; unset ones get today's defaults.
      const formats = endpointFormats({
        inputFormat: parsed.inputFormat,
        outputFormat: parsed.outputFormat,
        outputSchema: parsed.outputSchema,
      })
      assertFormatsAllowSchemas({
        inputFormat: formats.input,
        outputFormat: formats.output,
        inputSchema: parsed.inputSchema,
        outputSchema: parsed.outputSchema,
      })
      ac.require("structure:manage")
      return transact(ctx, async (repos) => {
        await requireFolder(repos, parsed.folderId)
        ac.assertFolderWritable(await ac.view(repos), parsed.folderId)
        await assertConnection(repos, parsed.connectionId)
        let slug: string
        if (parsed.slug !== undefined) {
          await assertSlugFree(repos, parsed.slug)
          slug = parsed.slug
        } else {
          slug = await uniqueSlug(repos, slugify(parsed.name))
        }
        const params = compactParams(parsed.params)
        const ts = now()
        const endpoint = await repos.aiEndpoints.create({
          id: ctx.newId(),
          folderId: parsed.folderId,
          name: parsed.name,
          slug,
          ...(parsed.description !== undefined && {
            description: parsed.description,
          }),
          systemPrompt: parsed.systemPrompt,
          connectionId: parsed.connectionId,
          model: parsed.model,
          ...(params && { params }),
          inputFormat: formats.input,
          outputFormat: formats.output,
          ...(parsed.inputSchema && { inputSchema: parsed.inputSchema }),
          ...(parsed.outputSchema && { outputSchema: parsed.outputSchema }),
          ...(parsed.pricing && { pricing: parsed.pricing }),
          createdAt: ts,
          updatedAt: ts,
        })
        await auditEndpoint(ctx, actor, repos, {
          action: "created",
          endpointId: endpoint.id,
          newValue: endpointAuditSnapshot(endpoint),
          at: ts,
        })
        emit(ctx, endpointEvent(actor, "endpoint.created", endpoint, ts))
        return endpoint
      })
    },

    /** Partial update by id or slug; moving = `folderId`. */
    async update(ref: string, input: unknown): Promise<AiEndpoint> {
      const parsed = UpdateAiEndpointInputSchema.parse(input)
      assertSchemas(parsed)
      ac.require("structure:manage")
      return transact(ctx, async (repos) => {
        const scope = await ac.view(repos)
        const endpoint = await requireEndpoint(repos, ref, scope)
        const patch: Patch<AiEndpoint> = {}
        if (parsed.name !== undefined) patch.name = parsed.name
        if (parsed.slug !== undefined && parsed.slug !== endpoint.slug) {
          await assertSlugFree(repos, parsed.slug, endpoint.id)
          patch.slug = parsed.slug
        }
        if (parsed.description !== undefined) {
          patch.description = parsed.description ?? undefined // null clears
        }
        if (parsed.systemPrompt !== undefined) {
          patch.systemPrompt = parsed.systemPrompt
        }
        if (
          parsed.connectionId !== undefined &&
          parsed.connectionId !== endpoint.connectionId
        ) {
          await assertConnection(repos, parsed.connectionId)
          patch.connectionId = parsed.connectionId
        }
        if (parsed.model !== undefined) patch.model = parsed.model
        if (parsed.params !== undefined) {
          patch.params = compactParams(parsed.params) // null/{} clears
        }
        if (parsed.inputFormat !== undefined) {
          patch.inputFormat = parsed.inputFormat
        }
        if (parsed.outputFormat !== undefined) {
          patch.outputFormat = parsed.outputFormat
        }
        if (parsed.inputSchema !== undefined) {
          patch.inputSchema = parsed.inputSchema ?? undefined
        }
        if (parsed.outputSchema !== undefined) {
          patch.outputSchema = parsed.outputSchema ?? undefined
        }
        if (parsed.pricing !== undefined) {
          patch.pricing = parsed.pricing ?? undefined
        }
        if (
          parsed.folderId !== undefined &&
          parsed.folderId !== endpoint.folderId
        ) {
          await requireFolder(repos, parsed.folderId)
          ac.assertFolderWritable(scope, parsed.folderId)
          patch.folderId = parsed.folderId
        }
        // Setting a schema without naming its side's format implies `json`
        // (as before formats existed); an explicit `text` is a 400 below.
        const current = endpointFormats(endpoint)
        if (
          parsed.inputSchema &&
          parsed.inputFormat === undefined &&
          current.input !== "json"
        ) {
          patch.inputFormat = "json"
        }
        if (
          parsed.outputSchema &&
          parsed.outputFormat === undefined &&
          current.output !== "json"
        ) {
          patch.outputFormat = "json"
        }
        assertFormatsAllowSchemas({ ...endpoint, ...patch })
        const before = endpointAuditSnapshot(endpoint)
        if (
          isDeepStrictEqual(
            before,
            endpointAuditSnapshot({ ...endpoint, ...patch })
          )
        ) {
          return withFormats(endpoint) // no-op
        }
        const ts = now()
        const updated = await repos.aiEndpoints.update(endpoint.id, {
          ...patch,
          updatedAt: ts,
        })
        if (!updated) throw new NotFoundError("Endpoint", endpoint.id)
        await auditEndpoint(ctx, actor, repos, {
          action: "updated",
          endpointId: updated.id,
          oldValue: before,
          newValue: endpointAuditSnapshot(updated),
          at: ts,
        })
        emit(ctx, endpointEvent(actor, "endpoint.updated", updated, ts))
        return withFormats(updated)
      })
    },

    /** Moves the endpoint into another folder, or top level with `null`. */
    async move(ref: string, folderId: unknown): Promise<AiEndpoint> {
      return service.update(ref, { folderId })
    },

    /** Deletes the endpoint (by id or slug). */
    async delete(ref: string): Promise<void> {
      ac.require("structure:manage")
      await transact(ctx, async (repos) => {
        const endpoint = await requireEndpoint(repos, ref, await ac.view(repos))
        await deleteEndpointCascade(ctx, actor, repos, endpoint, now())
      })
    },
  }
  return service
}
