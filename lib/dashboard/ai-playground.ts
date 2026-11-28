import type {
  EndpointField,
  EndpointFormFields,
} from "@/lib/dashboard/ai-endpoints"
import { endpointHref } from "@/lib/dashboard/ai-endpoints"
import type { ErrorInfo } from "@mcpocket/core/services/errors"
import type {
  AiExecutionOutcome,
  AiExecutionSummary,
} from "@mcpocket/core/services/ai-executions"

/**
 * Client-safe helpers of the endpoint testing playground (ai-endpoints/08):
 * run results, error presentation, number formatting and the editor-draft
 * comparison behind the "unsaved changes" notice.
 */

/** Playground tab of an endpoint. */
export const playgroundHref = (endpointId: string) =>
  `${endpointHref(endpointId)}/playground`

/**
 * One execution in the dashboard: the endpoint's history tab with the
 * execution inspector opened (`?execution=<id>`), mirroring the tube view's
 * `?item=<id>`. Built by ai-endpoints/09.
 */
export const executionHref = (endpointId: string, executionId: string) =>
  `${endpointHref(endpointId)}/history?execution=${encodeURIComponent(executionId)}`

/**
 * What a playground run returns. Every recorded execution (succeeded or
 * failed) is a run; errors that happen before anything is recorded (unknown
 * endpoint, missing capability, malformed request) are action errors.
 */
export type PlaygroundRun =
  | { status: "succeeded"; outcome: AiExecutionOutcome }
  | {
      status: "failed"
      executionId: string
      error: ErrorInfo
      /** The recorded execution (usage, cost, duration …), if readable. */
      execution: AiExecutionSummary | null
    }

/** `details.executionId` of an execution error, if any. */
export function errorExecutionId(error: ErrorInfo): string | null {
  const details = error.details
  if (details && typeof details === "object" && !Array.isArray(details)) {
    const id = (details as { executionId?: unknown }).executionId
    if (typeof id === "string") return id
  }
  return null
}

export type PlaygroundIssue = { path: string; message: string }

export type PlaygroundErrorView = {
  title: string
  message: string
  issues: PlaygroundIssue[]
}

const KIND_TITLES: Record<string, string> = {
  http: "Provider error",
  network: "Provider unreachable",
  invalid_response: "Invalid provider response",
  invalid_output: "Invalid output",
}

/** An execution / action error → heading, message and schema issues. */
export function playgroundErrorView(error: ErrorInfo): PlaygroundErrorView {
  const details =
    error.details && typeof error.details === "object"
      ? (error.details as Record<string, unknown>)
      : {}
  const rawIssues = Array.isArray(error.details)
    ? error.details
    : Array.isArray(details.issues)
      ? details.issues
      : []
  const issues: PlaygroundIssue[] = rawIssues
    .filter(
      (i): i is { path?: unknown; message: string } =>
        !!i && typeof i === "object" && typeof i.message === "string"
    )
    .map((i) => ({
      path: typeof i.path === "string" ? i.path : "",
      message: i.message,
    }))

  let title: string
  switch (error.code) {
    case "validation_error":
      title = errorExecutionId(error) ? "Invalid input" : "Validation failed"
      break
    case "provider_timeout":
      title = "Provider timed out"
      break
    case "provider_error": {
      const kind = typeof details.kind === "string" ? details.kind : ""
      title = KIND_TITLES[kind] ?? "Provider error"
      if (kind === "http" && typeof details.status === "number") {
        title += ` (HTTP ${details.status})`
      }
      break
    }
    case "conflict":
      title = "Connection problem"
      break
    case "not_found":
      title = "Not found"
      break
    case "forbidden":
      title = "Not allowed"
      break
    default:
      title = "Error"
  }
  return { title, message: error.message, issues }
}

/** US dollars: cents for ≥ $1, else 3 significant digits ($0.0000225). */
export function formatCost(cost: number | null | undefined): string {
  if (cost === null || cost === undefined) return "—"
  if (cost === 0) return "$0"
  if (Math.abs(cost) >= 1) return `$${cost.toFixed(2)}`
  return `$${Number(cost.toPrecision(3)).toString()}`
}

/** `850 ms`, `2.35 s`, `1 min 5 s`. */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "—"
  if (ms < 1000) return `${Math.round(ms)} ms`
  if (ms < 60_000) return `${Number((ms / 1000).toFixed(2))} s`
  const minutes = Math.floor(ms / 60_000)
  return `${minutes} min ${Math.round((ms % 60_000) / 1000)} s`
}

/** Fields of the editor draft that differ from the saved configuration. */
export function changedEndpointFields(
  saved: EndpointFormFields,
  draft: EndpointFormFields
): EndpointField[] {
  return (Object.keys(saved) as EndpointField[]).filter(
    (k) => saved[k] !== draft[k]
  )
}

const FIELD_LABELS: Record<EndpointField, string> = {
  name: "name",
  slug: "slug",
  description: "description",
  systemPrompt: "system prompt",
  connectionId: "connection",
  model: "model",
  temperature: "temperature",
  maxTokens: "max tokens",
  topP: "top P",
  stop: "stop sequences",
  frequencyPenalty: "frequency penalty",
  presencePenalty: "presence penalty",
  seed: "seed",
  inputFormat: "input format",
  outputFormat: "output format",
  inputSchema: "input schema",
  outputSchema: "output schema",
  inputPerMillion: "pricing",
  outputPerMillion: "pricing",
}

/** `["systemPrompt", "inputPerMillion", "outputPerMillion"]` → `"system prompt, pricing"`. */
export function describeChangedFields(fields: EndpointField[]): string {
  return [...new Set(fields.map((f) => FIELD_LABELS[f]))].join(", ")
}
