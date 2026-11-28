import { performance } from "node:perf_hooks"

import { z } from "zod"

import {
  ProviderError,
  type ChatCompletionRequest,
  type ChatCompletionResult,
  type ChatMessage,
} from "../ai/providers/types"
import { actorToString, type Actor } from "../domain/actor"
import {
  buildSystemPrompt,
  endpointFormats,
  parseJsonOutput,
} from "../domain/ai-endpoint-format"
import {
  AppError,
  NotFoundError,
  ProviderCallError,
  ValidationError,
} from "../domain/errors"
import { validateJsonSchema, type JsonSchemaIssue } from "../domain/json-schema"
import { PageInputSchema, type PageResult } from "../domain/pagination"
import {
  AiExecutionStatusSchema,
  isUuidRef,
  type AiConnection,
  type AiEndpoint,
  type AiExecution,
  type AiExecutionError,
  type AiExecutionUsage,
  type AiPricing,
} from "../domain/schemas"
import type { AiExecutionQuery } from "../storage"

import { createAccessControl, requireCapability } from "./access"
import { resolveAiConnection } from "./ai-connections"
import { createAiEndpointService } from "./ai-endpoints"
import type { ServiceContext } from "./context"

/** Max request body of an execution (REST `readJsonBody` limit). */
export const MAX_EXECUTION_BODY_BYTES = 1_000_000

export const ExecuteAiEndpointInputSchema = z.strictObject({
  /**
   * The endpoint's input. Input format `text`: a string, sent as-is. Input
   * format `json`: any JSON value, validated against the input schema and
   * sent as the user message (a string as-is, anything else as JSON text).
   * Default `{}`.
   */
  input: z.unknown().default({}),
})
export type ExecuteAiEndpointInput = z.input<
  typeof ExecuteAiEndpointInputSchema
>

/** Splits a comma list / accepts an array; empty entries are dropped. */
const listOf = <T extends z.ZodType<unknown, string>>(element: T) =>
  z
    .union([z.string(), z.array(z.string())])
    .transform((v) =>
      (Array.isArray(v) ? v : v.split(",")).map((s) => s.trim()).filter(Boolean)
    )
    .pipe(z.array(element).min(1))

const DAY_MS = 86_400_000

/** ISO datetime (with offset), or a date (`2026-11-28`, UTC). */
const DateBoundSchema = z.union([
  z.iso.datetime({ offset: true }),
  z.iso.date(),
])

/** Optional query-string value: blank = omitted. */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === "" ? undefined : v), schema.optional())

export const ListAiExecutionsInputSchema = PageInputSchema.extend({
  /**
   * Only executions of these endpoints (id or slug; one, an array or a comma
   * list). Unknown or out-of-scope endpoints are 404.
   */
  endpointId: optional(listOf(z.string().min(1).max(200))),
  /** `succeeded` / `failed` (one, an array or a comma list). */
  status: optional(listOf(AiExecutionStatusSchema)),
  /** Caller, exactly as stored (e.g. `api_key:ci`, `user:admin`). */
  actor: optional(z.string().min(1).max(500)),
  /** Requested model, exactly. */
  model: optional(z.string().min(1).max(200)),
  /** `createdAt >= from`; a date = start of that UTC day. */
  from: optional(DateBoundSchema),
  /** `createdAt < to`; a date = the whole UTC day included (< next day). */
  to: optional(DateBoundSchema),
  /** Case-insensitive text search over input, result and error message. */
  q: optional(z.string().max(500)),
})
export type ListAiExecutionsInput = z.input<typeof ListAiExecutionsInputSchema>

const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v)
const fromBound = (v: string) => new Date(Date.parse(v)).toISOString()
const toBound = (v: string) =>
  new Date(Date.parse(v) + (isDate(v) ? DAY_MS : 0)).toISOString()

/**
 * An execution in a list: everything but the system-prompt snapshot and the
 * raw provider response (fetch the single execution for those).
 */
export type AiExecutionSummary = Omit<
  AiExecution,
  "systemPrompt" | "rawResponse"
>

export function summarizeExecution(execution: AiExecution): AiExecutionSummary {
  const summary: Partial<AiExecution> = { ...execution }
  delete summary.systemPrompt
  delete summary.rawResponse
  return summary as AiExecutionSummary
}

export type ExecuteOptions = {
  /** Provider call timeout (default: the adapter's, 120 s). */
  timeoutMs?: number
  /** Aborts the provider call (e.g. the client went away). */
  signal?: AbortSignal
}

/** What a successful execution returns to the caller. */
export type AiExecutionOutcome = {
  executionId: string
  endpointId: string
  status: "succeeded"
  /** Parsed JSON with output format `json`, else the generated text (trimmed). */
  result: unknown
  /** Model that answered (provider-reported, else the requested one). */
  model: string
  finishReason: string | null
  usage: AiExecutionUsage | null
  cost: number | null
  costSource: "provider" | "pricing" | null
  durationMs: number
}

/** OpenRouter only reports `usage.cost` when asked to. */
export function providerExtraBody(
  connection: AiConnection
): Record<string, unknown> | undefined {
  try {
    const host = new URL(connection.baseUrl).hostname
    if (host === "openrouter.ai" || host.endsWith(".openrouter.ai")) {
      return { usage: { include: true } }
    }
  } catch {
    // stored base URLs are validated; ignore
  }
  return undefined
}

/**
 * Cost of a call: the provider-reported cost when present (OpenRouter
 * `usage.cost`), else estimated from the endpoint's per-1M-token pricing,
 * else null.
 */
export function executionCost(
  usage: ChatCompletionResult["usage"],
  pricing: AiPricing | undefined
): Pick<AiExecution, "cost" | "costSource"> {
  if (usage?.cost != null) return { cost: usage.cost, costSource: "provider" }
  if (
    pricing &&
    usage &&
    (usage.promptTokens !== null || usage.completionTokens !== null)
  ) {
    const cost =
      ((usage.promptTokens ?? 0) * pricing.inputPerMillion +
        (usage.completionTokens ?? 0) * pricing.outputPerMillion) /
      1_000_000
    return { cost: Number(cost.toFixed(12)), costSource: "pricing" }
  }
  return { cost: null, costSource: null }
}

const userContent = (input: unknown) =>
  typeof input === "string" ? input : JSON.stringify(input)

/** `^[a-zA-Z0-9_-]{1,64}$` name of the structured-output schema. */
const formatName = (endpoint: AiEndpoint) => endpoint.slug.slice(0, 64)

const prefixIssues = (issues: JsonSchemaIssue[], prefix: string) =>
  issues.map((i) => ({ ...i, path: `${prefix}${i.path}` }))

/** The same app error with `executionId` added to its details. */
function withExecutionId(error: AppError, executionId: string): AppError {
  const details =
    error.details && typeof error.details === "object"
      ? Array.isArray(error.details)
        ? { executionId, issues: error.details }
        : { ...error.details, executionId }
      : { executionId }
  return new AppError(error.code, error.message, details, { cause: error })
}

export type AiExecutionService = ReturnType<typeof createAiExecutionService>

/**
 * Executing AI endpoints (ai-endpoints/04). Needs `endpoints:execute`
 * (admin, operator, agent) and the endpoint in the caller's scope (else 404).
 * Every call that reaches a resolved endpoint is recorded as an
 * `AiExecution`, successful or failed; failures are thrown as app errors
 * whose `details.executionId` names the record:
 *
 * - input not a string (input format `text`) or not matching the input
 *   schema → 400 `validation_error` (`details: { executionId, issues }`),
 *   no provider call;
 * - connection unusable (e.g. key not decryptable) → its own error (409 …);
 * - provider HTTP / network / bad response → 502 `provider_error`, no answer
 *   in time → 504 `provider_timeout` (`details: { executionId, kind, status }`);
 * - output not JSON (output format `json`; one surrounding markdown code
 *   fence is tolerated) / not matching the output schema → 502 `provider_error`
 *   (`details: { executionId, kind: "invalid_output", issues? }`).
 *
 * The provider call runs outside any storage transaction; the execution is
 * written once it finished (skipped if the endpoint was deleted meanwhile).
 */
export function createAiExecutionService(ctx: ServiceContext, actor: Actor) {
  const { storage } = ctx
  const endpoints = createAiEndpointService(ctx, actor)
  const ac = createAccessControl(ctx, actor)

  async function persist(execution: AiExecution): Promise<void> {
    await storage.transaction(async (repos) => {
      // Deleted while the provider was answering: its history is gone too.
      if (!(await repos.aiEndpoints.get(execution.endpointId))) return
      await repos.aiExecutions.create(execution)
    })
  }

  return {
    /**
     * Execution history (ai-endpoints/05), newest first. Needs `read`;
     * executions of endpoints outside the caller's scope are left out.
     * Entries are `AiExecutionSummary` (no system prompt / raw response).
     */
    async list(input: unknown = {}): Promise<PageResult<AiExecutionSummary>> {
      const parsed = ListAiExecutionsInputSchema.parse(input)
      const { offset, limit } = parsed
      ac.require("read")
      const empty = { data: [], page: { offset, limit, total: 0 } }

      let endpointIds: string[] | undefined
      if (parsed.endpointId) {
        // Resolves id or slug; unknown / out of scope → 404.
        const resolved = await Promise.all(
          parsed.endpointId.map((ref) => endpoints.get(ref))
        )
        endpointIds = [...new Set(resolved.map((e) => e.id))]
      } else if (ac.restricted) {
        const scope = await ac.view()
        endpointIds = (await storage.aiEndpoints.list())
          .filter((e) => scope.canAccessLeaf("endpoint", e))
          .map((e) => e.id)
        if (endpointIds.length === 0) return empty
      }

      const query: Omit<AiExecutionQuery, "offset" | "limit"> = {
        ...(endpointIds && {
          endpointId: endpointIds.length === 1 ? endpointIds[0] : endpointIds,
        }),
        ...(parsed.status && { status: parsed.status }),
        ...(parsed.actor !== undefined && { actor: parsed.actor }),
        ...(parsed.model !== undefined && { model: parsed.model }),
        ...(parsed.from !== undefined && { from: fromBound(parsed.from) }),
        ...(parsed.to !== undefined && { to: toBound(parsed.to) }),
        ...(parsed.q?.trim() && { text: parsed.q }),
      }
      const [data, total] = await Promise.all([
        storage.aiExecutions.list({ ...query, offset, limit }),
        storage.aiExecutions.count(query),
      ])
      return {
        data: data.map(summarizeExecution),
        page: { offset, limit, total },
      }
    },

    /**
     * One execution with every recorded detail (system-prompt snapshot, raw
     * provider response, …). Needs `read`; 404 when unknown or its endpoint
     * is outside the caller's scope.
     */
    async get(id: string): Promise<AiExecution> {
      ac.require("read")
      const execution =
        typeof id === "string" && isUuidRef(id)
          ? await storage.aiExecutions.get(id.toLowerCase())
          : null
      if (!execution) throw new NotFoundError("Execution", String(id))
      if (ac.restricted) {
        // Scope is decided by the endpoint; without one it cannot be granted.
        const endpoint = await storage.aiEndpoints.get(execution.endpointId)
        const scope = await ac.view()
        if (!endpoint || !scope.canAccessLeaf("endpoint", endpoint)) {
          throw new NotFoundError("Execution", id)
        }
      }
      return execution
    },

    /**
     * Runs an endpoint (by id or slug) with `{ input }` and records the
     * execution. Used by REST (`POST /api/ai/endpoints/{id}/execute`), and
     * meant for MCP and the dashboard playground alike.
     */
    async execute(
      ref: string,
      body: unknown,
      options: ExecuteOptions = {}
    ): Promise<AiExecutionOutcome> {
      const { input } = ExecuteAiEndpointInputSchema.parse(body ?? {})
      requireCapability(actor, "endpoints:execute")
      const endpoint = await endpoints.get(ref)

      const id = ctx.newId()
      const createdAt = ctx.clock.now().toISOString()
      const started = performance.now()
      const formats = endpointFormats(endpoint)
      const structured = formats.output === "json"
      // The full system message (own prompt + appended rules), as sent.
      const systemPrompt = buildSystemPrompt(endpoint)
      let connection: AiConnection | null = null

      const record = async (
        fields: Partial<AiExecution> & Pick<AiExecution, "status" | "error">
      ): Promise<AiExecution> => {
        const execution: AiExecution = {
          id,
          endpointId: endpoint.id,
          endpointSlug: endpoint.slug,
          actor: actorToString(actor),
          input,
          systemPrompt,
          connectionId: endpoint.connectionId,
          connectionName: connection?.name ?? null,
          adapter: connection?.adapter ?? null,
          model: endpoint.model,
          responseModel: null,
          ...(endpoint.params && { params: endpoint.params }),
          structured,
          finishReason: null,
          usage: null,
          cost: null,
          costSource: null,
          durationMs: Math.max(0, Math.round(performance.now() - started)),
          createdAt,
          completedAt: ctx.clock.now().toISOString(),
          ...fields,
        }
        await persist(execution)
        return execution
      }
      const fail = (
        error: AiExecutionError,
        extra: Partial<AiExecution> = {}
      ) => record({ status: "failed", error, ...extra })

      // 1. Input format / schema (no provider call when it does not match).
      if (formats.input === "text" && typeof input !== "string") {
        const message = "Input must be a string (the endpoint takes text input)"
        const issues = [{ path: "input", message, keyword: "type" }]
        await fail({ kind: "invalid_input", message, issues })
        throw new ValidationError(message, { executionId: id, issues })
      }
      if (formats.input === "json" && endpoint.inputSchema) {
        const issues = prefixIssues(
          validateJsonSchema(endpoint.inputSchema, input),
          "input"
        )
        if (issues.length > 0) {
          const message = "Input does not match the endpoint's input schema"
          await fail({ kind: "invalid_input", message, issues })
          throw new ValidationError(message, { executionId: id, issues })
        }
      }

      // 2. Connection (decrypts the key; never leaves this function).
      let resolved: Awaited<ReturnType<typeof resolveAiConnection>>
      try {
        resolved = await resolveAiConnection(storage, endpoint.connectionId)
      } catch (error) {
        if (!(error instanceof AppError)) throw error
        await fail({ kind: "connection", message: error.message })
        throw withExecutionId(error, id)
      }
      connection = resolved.connection

      // 3. Provider call.
      const messages: ChatMessage[] = [
        { role: "system", content: systemPrompt },
        { role: "user", content: userContent(input) },
      ]
      const request: ChatCompletionRequest = {
        model: endpoint.model,
        messages,
        ...(endpoint.params && { params: endpoint.params }),
      }
      if (formats.output === "json") {
        request.responseFormat = endpoint.outputSchema
          ? {
              // Not strict: user schemas rarely meet OpenAI's strict-mode
              // rules; the output is validated here instead.
              type: "json_schema",
              name: formatName(endpoint),
              schema: endpoint.outputSchema,
              strict: false,
            }
          : { type: "json_object" }
      }
      const extraBody = providerExtraBody(resolved.connection)
      if (extraBody) request.extraBody = extraBody

      let completion: ChatCompletionResult
      try {
        completion = await resolved.adapter.chatCompletion(
          resolved.target,
          request,
          { timeoutMs: options.timeoutMs, signal: options.signal }
        )
      } catch (error) {
        if (!(error instanceof ProviderError)) {
          if (options.signal?.aborted) {
            await fail({ kind: "network", message: "The call was cancelled" })
          }
          throw error
        }
        await fail(
          {
            kind: error.kind,
            message: error.message,
            status: error.status,
          },
          error.body != null ? { rawResponse: error.body } : {}
        )
        throw new ProviderCallError(
          error.kind === "timeout" ? "provider_timeout" : "provider_error",
          error.message,
          { executionId: id, kind: error.kind, status: error.status }
        )
      }

      const usage: AiExecutionUsage | null = completion.usage && {
        promptTokens: completion.usage.promptTokens,
        completionTokens: completion.usage.completionTokens,
        totalTokens: completion.usage.totalTokens,
      }
      const answered = {
        rawResponse: completion.raw,
        responseModel: completion.model,
        finishReason: completion.finishReason,
        usage,
        ...executionCost(completion.usage, endpoint.pricing),
      }

      // 4. Output: plain text, or JSON (matching the output schema, if any).
      let result: unknown = completion.content?.trim() ?? null
      if (formats.output === "json") {
        let failure: AiExecutionError | null = null
        if (completion.content === null) {
          failure = {
            kind: "invalid_output",
            message: "The provider returned no output",
          }
        } else {
          try {
            result = parseJsonOutput(completion.content)
          } catch {
            failure = {
              kind: "invalid_output",
              message: "The output is not valid JSON",
            }
          }
          if (!failure && endpoint.outputSchema) {
            const issues = prefixIssues(
              validateJsonSchema(endpoint.outputSchema, result),
              "result"
            )
            if (issues.length > 0) {
              failure = {
                kind: "invalid_output",
                message:
                  "The output does not match the endpoint's output schema",
                issues,
              }
            }
          }
        }
        if (failure) {
          await fail(failure, answered)
          throw new ProviderCallError("provider_error", failure.message, {
            executionId: id,
            kind: failure.kind,
            ...(failure.issues && { issues: failure.issues }),
          })
        }
      }

      const execution = await record({
        status: "succeeded",
        error: null,
        result,
        ...answered,
      })
      return {
        executionId: id,
        endpointId: endpoint.id,
        status: "succeeded",
        result,
        model: execution.responseModel ?? execution.model,
        finishReason: execution.finishReason,
        usage: execution.usage,
        cost: execution.cost,
        costSource: execution.costSource,
        durationMs: execution.durationMs,
      }
    },
  }
}
