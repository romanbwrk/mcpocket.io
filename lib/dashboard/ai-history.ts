import {
  DEFAULT_PAGE_SIZE,
  PAGE_SIZES,
  toURLSearchParams,
  type SearchParamsRecord,
} from "@/lib/dashboard/tube-query"
import { endpointHref } from "@/lib/dashboard/ai-endpoints"
import {
  AI_EXECUTION_STATUSES,
  type AiExecutionError,
  type AiExecutionStatus,
} from "@mcpocket/core/domain/schemas"
import type { ListAiExecutionsInput } from "@mcpocket/core/services/ai-executions"

/**
 * Execution history URL state (ai-endpoints/09, client-safe). The query
 * string uses the filter names of `GET /api/ai/executions` (ticket 05):
 * `endpointId` (global page only), `status=a,b`, `actor`, `model`,
 * `from` / `to` (dates or ISO datetimes; `to` date = whole day), `q` — plus
 * `page` (1-based), `limit` (page size) and `execution` (id of the
 * execution open in the inspector). Parsing is lenient: malformed values are
 * dropped so a hand-edited URL never breaks the page; the service validates
 * the canonical result again.
 */

/** Global execution history (AI section). */
export const AI_HISTORY_PATH = "/dashboard/ai/history"

/** History tab of an endpoint. */
export const endpointHistoryHref = (endpointId: string) =>
  `${endpointHref(endpointId)}/history`

export type HistoryQuery = {
  /** Endpoint ids / slugs (global page; the endpoint tab fixes its own). */
  endpointId: string[]
  status: AiExecutionStatus[]
  /** Caller, exactly as stored (`user:admin`, `api_key:ci`). */
  actor?: string
  /** Requested model, exactly. */
  model?: string
  /** `YYYY-MM-DD` or ISO datetime (inclusive). */
  from?: string
  /** `YYYY-MM-DD` (whole day included) or ISO datetime (exclusive). */
  to?: string
  /** Text search over input, result and error message. */
  q?: string
  /** 1-based page number. */
  page: number
  limit: number
  /** Execution open in the inspector (kept across filter / page changes). */
  execution?: string
}

export const EMPTY_HISTORY_QUERY: HistoryQuery = {
  endpointId: [],
  status: [],
  page: 1,
  limit: DEFAULT_PAGE_SIZE,
}

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATE_RE = /^\d{4}-\d{2}-\d{2}(T.+)?$/

function list(params: URLSearchParams, key: string): string[] {
  return params
    .getAll(key)
    .flatMap((v) => v.split(","))
    .map((v) => v.trim())
    .filter(Boolean)
}

function text(
  params: URLSearchParams,
  key: string,
  max = 500
): string | undefined {
  const value = params.get(key)?.trim()
  return value && value.length <= max ? value : undefined
}

function int(params: URLSearchParams, key: string): number | undefined {
  const value = text(params, key)
  return value !== undefined && /^\d+$/.test(value) ? Number(value) : undefined
}

function date(params: URLSearchParams, key: string): string | undefined {
  const value = text(params, key)
  return value && DATE_RE.test(value) && !Number.isNaN(Date.parse(value))
    ? value
    : undefined
}

/** Lenient URL → view state. */
export function parseHistoryQuery(
  input: SearchParamsRecord | URLSearchParams
): HistoryQuery {
  const params = toURLSearchParams(input)
  const statuses = new Set(list(params, "status"))
  const page = int(params, "page")
  const limit = int(params, "limit")
  const execution = text(params, "execution")
  return {
    endpointId: [
      ...new Set(list(params, "endpointId").filter((v) => v.length <= 200)),
    ],
    status: AI_EXECUTION_STATUSES.filter((s) => statuses.has(s)),
    actor: text(params, "actor"),
    model: text(params, "model", 200),
    from: date(params, "from"),
    to: date(params, "to"),
    q: text(params, "q"),
    page: page && page > 0 ? page : 1,
    limit: (PAGE_SIZES as readonly number[]).includes(limit ?? 0)
      ? (limit as number)
      : DEFAULT_PAGE_SIZE,
    execution: execution && ID_RE.test(execution) ? execution : undefined,
  }
}

/** Filter-only query params (no `page` / `limit` / `execution`), canonical order. */
export function historyFilterParams(query: HistoryQuery): URLSearchParams {
  const out = new URLSearchParams()
  if (query.endpointId.length) out.set("endpointId", query.endpointId.join(","))
  if (query.status.length) out.set("status", query.status.join(","))
  if (query.actor) out.set("actor", query.actor)
  if (query.model) out.set("model", query.model)
  if (query.from) out.set("from", query.from)
  if (query.to) out.set("to", query.to)
  if (query.q) out.set("q", query.q)
  return out
}

/**
 * Canonical query string (defaults omitted), without the leading `?`.
 * `withExecution: false` drops the inspector param (Suspense keys of the list).
 */
export function historySearch(
  query: HistoryQuery,
  { withExecution = true }: { withExecution?: boolean } = {}
): string {
  const out = historyFilterParams(query)
  if (query.page > 1) out.set("page", String(query.page))
  if (query.limit !== DEFAULT_PAGE_SIZE) out.set("limit", String(query.limit))
  if (withExecution && query.execution) out.set("execution", query.execution)
  return out.toString()
}

/**
 * `pathname?query` for a patched view state. Filter and page-size changes
 * reset to page 1; `{ execution: id | undefined }` opens / closes the
 * inspector.
 */
export function historyHref(
  pathname: string,
  query: HistoryQuery,
  patch: Partial<HistoryQuery> = {}
): string {
  const filterChanged = Object.keys(patch).some(
    (k) => k !== "page" && k !== "limit" && k !== "execution"
  )
  const next: HistoryQuery = {
    ...query,
    ...(filterChanged || patch.limit !== undefined ? { page: 1 } : {}),
    ...patch,
  }
  const search = historySearch(next)
  return search ? `${pathname}?${search}` : pathname
}

/** Number of active filters (search included). */
export function historyFilterCount(query: HistoryQuery): number {
  return (
    (query.endpointId.length ? 1 : 0) +
    (query.status.length ? 1 : 0) +
    (query.actor ? 1 : 0) +
    (query.model ? 1 : 0) +
    (query.from ? 1 : 0) +
    (query.to ? 1 : 0) +
    (query.q ? 1 : 0)
  )
}

/**
 * View state → `services.aiExecutions.list` input. `endpointId` pins the
 * list to one endpoint (the endpoint's history tab) and ignores the URL's.
 */
export function historyListInput(
  query: HistoryQuery,
  endpointId?: string
): ListAiExecutionsInput {
  const endpoints = endpointId ? [endpointId] : query.endpointId
  return {
    offset: (query.page - 1) * query.limit,
    limit: query.limit,
    ...(endpoints.length && { endpointId: endpoints }),
    ...(query.status.length && { status: query.status }),
    ...(query.actor && { actor: query.actor }),
    ...(query.model && { model: query.model }),
    ...(query.from && { from: query.from }),
    ...(query.to && { to: query.to }),
    ...(query.q && { q: query.q }),
  }
}

const ERROR_KIND_TITLES: Record<AiExecutionError["kind"], string> = {
  invalid_input: "Invalid input",
  connection: "Connection problem",
  http: "Provider error",
  network: "Provider unreachable",
  timeout: "Provider timed out",
  invalid_response: "Invalid provider response",
  invalid_output: "Invalid output",
}

/** Heading of a recorded execution error (`Provider error (HTTP 401)`). */
export function executionErrorTitle(error: AiExecutionError): string {
  const title = ERROR_KIND_TITLES[error.kind] ?? "Error"
  return error.kind === "http" && typeof error.status === "number"
    ? `${title} (HTTP ${error.status})`
    : title
}

/** `1234` → `1,234`; null → `—`. */
export function formatTokens(tokens: number | null | undefined): string {
  return tokens === null || tokens === undefined
    ? "—"
    : tokens.toLocaleString("en-US")
}
