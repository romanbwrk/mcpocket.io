import { isDeepStrictEqual } from "node:util"

import { z } from "zod"

import {
  getProviderAdapter,
  ProviderError,
  type ProviderAdapter,
  type ProviderErrorKind,
  type ProviderTarget,
} from "../ai/providers"
import {
  encryptionKeyFromEnv,
  ENCRYPTION_KEY_ENV,
  EncryptionKeyError,
  openSecret,
  sealSecret,
} from "../ai/secret-box"
import { actorToString, type Actor } from "../domain/actor"
import { ConflictError, NotFoundError } from "../domain/errors"
import {
  AiBaseUrlSchema,
  AiHeadersSchema,
  AiProviderAdapterSchema,
  IdSchema,
  type AiConnection,
  type AiProviderAdapterId,
  type AuditEvent,
} from "../domain/schemas"
import type { Patch, Repositories } from "../storage"

import { requireCapability } from "./access"
import type { ServiceContext } from "./context"
import { transact } from "./events"

const NameSchema = z.string().trim().min(1).max(100)
const ApiKeySchema = z.string().trim().min(1).max(4000)

/** Headers the adapter sets itself. */
const RESERVED_HEADERS = new Set([
  "authorization",
  "content-type",
  "content-length",
  "accept",
  "host",
])

const HeadersInputSchema = AiHeadersSchema.refine(
  (h) => !Object.keys(h).some((k) => RESERVED_HEADERS.has(k.toLowerCase())),
  {
    message: `Extra headers cannot set ${[...RESERVED_HEADERS].join(", ")} (the API key is sent as Authorization: Bearer)`,
  }
)

export const CreateAiConnectionInputSchema = z.strictObject({
  name: NameSchema,
  adapter: AiProviderAdapterSchema.default("openai-compatible"),
  baseUrl: AiBaseUrlSchema,
  /** Omit / null for providers without auth (local Ollama, vLLM). */
  apiKey: ApiKeySchema.nullable().optional(),
  headers: HeadersInputSchema.default({}),
})
export type CreateAiConnectionInput = z.input<
  typeof CreateAiConnectionInputSchema
>

export const UpdateAiConnectionInputSchema = z
  .strictObject({
    name: NameSchema.optional(),
    adapter: AiProviderAdapterSchema.optional(),
    baseUrl: AiBaseUrlSchema.optional(),
    /** Omitted: keep the stored key; null: remove it; string: replace it. */
    apiKey: ApiKeySchema.nullable().optional(),
    /** Replaces all extra headers. */
    headers: HeadersInputSchema.optional(),
  })
  .refine((input) => Object.values(input).some((v) => v !== undefined), {
    message:
      "At least one of name, adapter, baseUrl, apiKey, headers is required",
  })
export type UpdateAiConnectionInput = z.input<
  typeof UpdateAiConnectionInputSchema
>

/** A connection as returned by services: the API key only masked. */
export type AiConnectionView = {
  id: string
  name: string
  adapter: AiProviderAdapterId
  baseUrl: string
  hasApiKey: boolean
  /** `••••abcd` (last 4 characters), or null without a key. */
  apiKeyMasked: string | null
  headers: Record<string, string>
  createdBy: string
  createdAt: string
  updatedAt: string
}

/** Result of "test connection" (`GET {baseUrl}/models`). */
export type AiConnectionTestResult =
  | { ok: true; durationMs: number; models: string[] }
  | {
      ok: false
      durationMs: number
      error: {
        kind: ProviderErrorKind | "configuration"
        status: number | null
        message: string
      }
    }

export const maskApiKey = (last4: string | null): string | null =>
  last4 === null ? null : `••••${last4}`

export function toAiConnectionView(c: AiConnection): AiConnectionView {
  return {
    id: c.id,
    name: c.name,
    adapter: c.adapter,
    baseUrl: c.baseUrl,
    hasApiKey: c.apiKeyEncrypted !== null,
    apiKeyMasked: maskApiKey(c.apiKeyLast4),
    headers: c.headers,
    createdBy: c.createdBy,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  }
}

/** Audit snapshot: settings and the masked key, never the key. */
const auditSnapshot = (c: AiConnection) => ({
  name: c.name,
  adapter: c.adapter,
  baseUrl: c.baseUrl,
  apiKey: maskApiKey(c.apiKeyLast4),
  headerNames: Object.keys(c.headers).sort(),
})

/** Things that reference a connection and block its deletion. */
export type AiConnectionDependent = {
  /** Singular noun for messages ("endpoint"). */
  label: string
  count(repos: Repositories, connectionId: string): Promise<number>
}
export const AI_CONNECTION_DEPENDENTS: AiConnectionDependent[] = [
  {
    label: "endpoint",
    count: (repos, connectionId) => repos.aiEndpoints.count({ connectionId }),
  },
]

/** What an endpoint editor needs to pick a connection (no URL, no key). */
export type AiConnectionOption = {
  id: string
  name: string
  adapter: AiProviderAdapterId
}

/** Model list of a connection (model dropdown); see `aiConnections.models`. */
export type AiConnectionModels =
  | { supported: true; models: { id: string; name: string | null }[] }
  | { supported: false; message: string }

/** The 32-byte key, or a clear error when `MCPOCKET_ENCRYPTION_KEY` is missing / too short. */
function requireEncryptionKey(): Buffer {
  let key: Buffer | null
  try {
    key = encryptionKeyFromEnv()
  } catch (error) {
    throw new ConflictError((error as Error).message, {
      reason: "encryption_key_invalid",
      env: ENCRYPTION_KEY_ENV,
    })
  }
  if (!key) {
    throw new ConflictError(
      `AI provider connections need a server encryption secret: set ${ENCRYPTION_KEY_ENV} (e.g. \`openssl rand -base64 32\`) and restart`,
      { reason: "encryption_key_missing", env: ENCRYPTION_KEY_ENV }
    )
  }
  return key
}

function seal(apiKey: string, connectionId: string) {
  return {
    apiKeyEncrypted: sealSecret(apiKey, requireEncryptionKey(), connectionId),
    apiKeyLast4: apiKey.slice(-4),
  }
}

/** Decrypts the connection into what an adapter needs. Throws `ConflictError` on key problems. */
export function aiConnectionTarget(connection: AiConnection): ProviderTarget {
  let apiKey: string | null = null
  if (connection.apiKeyEncrypted !== null) {
    try {
      apiKey = openSecret(
        connection.apiKeyEncrypted,
        requireEncryptionKey(),
        connection.id
      )
    } catch (error) {
      if (!(error instanceof EncryptionKeyError)) throw error
      throw new ConflictError(
        `API key of connection "${connection.name}" cannot be decrypted (was ${ENCRYPTION_KEY_ENV} changed?); enter the key again`,
        { reason: "api_key_undecryptable", env: ENCRYPTION_KEY_ENV }
      )
    }
  }
  return { baseUrl: connection.baseUrl, apiKey, headers: connection.headers }
}

export type ResolvedAiConnection = {
  connection: AiConnection
  adapter: ProviderAdapter
  target: ProviderTarget
}

/**
 * Loads a connection with its decrypted key and adapter, for making provider
 * calls (ticket 04's endpoint execution). Deliberately NOT capability-gated:
 * callers check their own permission (e.g. executing an endpoint) first, and
 * must never return `target` to clients.
 */
export async function resolveAiConnection(
  repos: Pick<Repositories, "aiConnections">,
  id: string
): Promise<ResolvedAiConnection> {
  IdSchema.parse(id)
  const connection = await repos.aiConnections.get(id)
  if (!connection) throw new NotFoundError("AI connection", id)
  return {
    connection,
    adapter: getProviderAdapter(connection.adapter),
    target: aiConnectionTarget(connection),
  }
}

export type AiConnectionService = ReturnType<typeof createAiConnectionService>

/**
 * AI provider connections (ai-endpoints/02). Admin only (`access:manage`,
 * like API keys and webhooks); every change writes an access audit event
 * (`ai_connection.*`, targetType `ai_connection`) without the key.
 */
export function createAiConnectionService(ctx: ServiceContext, actor: Actor) {
  const { storage } = ctx
  const now = () => ctx.clock.now().toISOString()
  const admin = () => requireCapability(actor, "access:manage")

  async function audit(
    repos: Repositories,
    event: Omit<AuditEvent, "id" | "actor" | "createdAt" | "targetType"> & {
      at: string
    }
  ) {
    const { at, ...rest } = event
    await repos.audit.append({
      id: ctx.newId(),
      targetType: "ai_connection",
      actor: actorToString(actor),
      createdAt: at,
      ...rest,
    })
  }

  async function requireConnection(
    repos: Pick<Repositories, "aiConnections">,
    id: string
  ): Promise<AiConnection> {
    IdSchema.parse(id)
    const connection = await repos.aiConnections.get(id)
    if (!connection) throw new NotFoundError("AI connection", id)
    return connection
  }

  /** Names are unique (case-insensitive), so endpoints can show them unambiguously. */
  async function assertUniqueName(
    repos: Repositories,
    name: string,
    exceptId?: string
  ) {
    const lower = name.toLowerCase()
    const clash = (await repos.aiConnections.list()).find(
      (c) => c.id !== exceptId && c.name.toLowerCase() === lower
    )
    if (clash) {
      throw new ConflictError(`An AI connection named "${name}" exists`, {
        id: clash.id,
      })
    }
  }

  return {
    /**
     * `{ id, name, adapter }` of every connection, for endpoint editors
     * (connection picker). Needs `structure:manage` only, not admin.
     */
    async options(): Promise<AiConnectionOption[]> {
      requireCapability(actor, "structure:manage")
      return (await storage.aiConnections.list()).map((c) => ({
        id: c.id,
        name: c.name,
        adapter: c.adapter,
      }))
    },

    /**
     * Models the connection's provider lists (`GET {baseUrl}/models`), for
     * the endpoint editor's model dropdown. Needs `structure:manage` only.
     * A provider without a usable `/models` is `{ supported: false }`
     * (callers fall back to a free-text model id); never throws for
     * provider / key problems.
     */
    async models(id: string): Promise<AiConnectionModels> {
      requireCapability(actor, "structure:manage")
      const connection = await requireConnection(storage, id)
      try {
        const models = await getProviderAdapter(connection.adapter).listModels(
          aiConnectionTarget(connection)
        )
        return {
          supported: true,
          models: models
            .map((m) => ({ id: m.id, name: m.name }))
            .sort((a, b) => a.id.localeCompare(b.id)),
        }
      } catch (error) {
        if (error instanceof ProviderError || error instanceof ConflictError) {
          return { supported: false, message: error.message }
        }
        throw error
      }
    },

    /** All connections, oldest first; keys masked. */
    async list(): Promise<AiConnectionView[]> {
      admin()
      return (await storage.aiConnections.list()).map(toAiConnectionView)
    },

    async get(id: string): Promise<AiConnectionView> {
      admin()
      return toAiConnectionView(await requireConnection(storage, id))
    },

    /** Refused (409) while `MCPOCKET_ENCRYPTION_KEY` is not set. */
    async create(input: unknown): Promise<AiConnectionView> {
      admin()
      const parsed = CreateAiConnectionInputSchema.parse(input)
      requireEncryptionKey()
      const id = ctx.newId()
      const sealed = parsed.apiKey
        ? seal(parsed.apiKey, id)
        : { apiKeyEncrypted: null, apiKeyLast4: null }
      return transact(ctx, async (repos) => {
        await assertUniqueName(repos, parsed.name)
        const ts = now()
        const connection = await repos.aiConnections.create({
          id,
          name: parsed.name,
          adapter: parsed.adapter,
          baseUrl: parsed.baseUrl,
          ...sealed,
          headers: parsed.headers,
          createdBy: actorToString(actor),
          createdAt: ts,
          updatedAt: ts,
        })
        await audit(repos, {
          action: "ai_connection.created",
          targetId: id,
          newValue: auditSnapshot(connection),
          at: ts,
        })
        return toAiConnectionView(connection)
      })
    },

    /** Partial update; without `apiKey` the stored key is kept. */
    async update(id: string, input: unknown): Promise<AiConnectionView> {
      admin()
      const parsed = UpdateAiConnectionInputSchema.parse(input)
      return transact(ctx, async (repos) => {
        const connection = await requireConnection(repos, id)
        const patch: Patch<AiConnection> = {}
        if (parsed.name !== undefined) {
          await assertUniqueName(repos, parsed.name, id)
          patch.name = parsed.name
        }
        if (parsed.adapter !== undefined) patch.adapter = parsed.adapter
        if (parsed.baseUrl !== undefined) patch.baseUrl = parsed.baseUrl
        if (parsed.headers !== undefined) patch.headers = parsed.headers
        let keyChanged = false
        if (parsed.apiKey === null && connection.apiKeyEncrypted !== null) {
          patch.apiKeyEncrypted = null
          patch.apiKeyLast4 = null
          keyChanged = true
        } else if (typeof parsed.apiKey === "string") {
          Object.assign(patch, seal(parsed.apiKey, id))
          keyChanged = true
        }
        const candidate = { ...connection, ...patch }
        if (
          !keyChanged &&
          isDeepStrictEqual(auditSnapshot(connection), auditSnapshot(candidate))
        ) {
          return toAiConnectionView(connection) // no-op
        }
        const ts = now()
        const updated = await repos.aiConnections.update(id, {
          ...patch,
          updatedAt: ts,
        })
        if (!updated) throw new NotFoundError("AI connection", id)
        await audit(repos, {
          action: "ai_connection.updated",
          targetId: id,
          oldValue: auditSnapshot(connection),
          newValue: { ...auditSnapshot(updated), apiKeyChanged: keyChanged },
          at: ts,
        })
        return toAiConnectionView(updated)
      })
    },

    /** Refused (409, with counts) while anything still uses the connection. */
    async delete(id: string): Promise<void> {
      admin()
      await transact(ctx, async (repos) => {
        const connection = await requireConnection(repos, id)
        const dependents: Record<string, number> = {}
        for (const dependent of AI_CONNECTION_DEPENDENTS) {
          const n = await dependent.count(repos, id)
          if (n > 0) dependents[dependent.label] = n
        }
        const entries = Object.entries(dependents)
        if (entries.length) {
          const list = entries
            .map(([label, n]) => `${n} ${label}${n === 1 ? "" : "s"}`)
            .join(", ")
          throw new ConflictError(
            `AI connection "${connection.name}" is used by ${list}; point them to another connection first`,
            { dependents }
          )
        }
        await repos.aiConnections.delete(id)
        await audit(repos, {
          action: "ai_connection.deleted",
          targetId: id,
          oldValue: auditSnapshot(connection),
          at: now(),
        })
      })
    },

    /**
     * "Test connection": calls the provider's `/models`. Never throws for
     * provider / key problems: they come back as `{ ok: false, error }`.
     */
    async test(id: string): Promise<AiConnectionTestResult> {
      admin()
      const connection = await requireConnection(storage, id)
      const started = performance.now()
      const elapsed = () => Math.round(performance.now() - started)
      try {
        const target = aiConnectionTarget(connection)
        const models = await getProviderAdapter(connection.adapter).listModels(
          target
        )
        return {
          ok: true,
          durationMs: elapsed(),
          models: models.map((m) => m.id),
        }
      } catch (error) {
        if (error instanceof ProviderError) {
          return {
            ok: false,
            durationMs: elapsed(),
            error: {
              kind: error.kind,
              status: error.status,
              message: error.message,
            },
          }
        }
        if (error instanceof ConflictError) {
          return {
            ok: false,
            durationMs: elapsed(),
            error: {
              kind: "configuration",
              status: null,
              message: error.message,
            },
          }
        }
        throw error
      }
    },
  }
}
