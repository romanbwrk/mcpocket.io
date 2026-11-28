import { parseSchemaText } from "@/lib/dashboard/tube-settings"
import { endpointFormats } from "@mcpocket/core/domain/ai-endpoint-format"
import type {
  AiEndpoint,
  AiEndpointFormat,
  AiGenerationParams,
  AiPricing,
} from "@mcpocket/core/domain/schemas"
import type { ErrorInfo } from "@mcpocket/core/services/errors"

/**
 * Client-safe helpers for the AI endpoint editor (ai-endpoints/07): stored
 * endpoint → form strings, form strings → service input (checked locally for
 * obvious mistakes; the service validates everything again), and service
 * errors → the form field they belong to.
 */

/** Dashboard page of an endpoint (configuration tab). */
export const endpointHref = (id: string) => `/dashboard/endpoints/${id}`

/** `/dashboard/endpoints/<id>[/...]` → `<id>`. */
export function activeEndpointId(pathname: string): string | null {
  return /^\/dashboard\/endpoints\/([^/]+)/.exec(pathname)?.[1] ?? null
}

export type EndpointFormFields = {
  name: string
  slug: string
  description: string
  systemPrompt: string
  connectionId: string
  model: string
  temperature: string
  maxTokens: string
  topP: string
  /** One stop sequence per line. */
  stop: string
  frequencyPenalty: string
  presencePenalty: string
  seed: string
  inputFormat: AiEndpointFormat
  outputFormat: AiEndpointFormat
  /**
   * JSON text; empty = no schema. Only used when its side's format is
   * `json`: with `text` it is kept while editing (switching back restores
   * it) but saved as no schema.
   */
  inputSchema: string
  outputSchema: string
  /** Both empty = no pricing. */
  inputPerMillion: string
  outputPerMillion: string
}

export type EndpointField = keyof EndpointFormFields

export type EndpointFieldErrors = Partial<Record<EndpointField, string>>

/** The editable configuration, as the service takes it (`null` clears). */
export type EndpointConfigInput = {
  name: string
  slug: string
  description: string | null
  systemPrompt: string
  connectionId: string
  model: string
  params: AiGenerationParams | null
  inputFormat: AiEndpointFormat
  outputFormat: AiEndpointFormat
  inputSchema: Record<string, unknown> | null
  outputSchema: Record<string, unknown> | null
  pricing: AiPricing | null
}

const str = (v: number | undefined) => (v === undefined ? "" : String(v))
const json = (v: Record<string, unknown> | undefined) =>
  v ? JSON.stringify(v, null, 2) : ""

/** Stored endpoint → form strings. */
export function endpointFormFields(endpoint: AiEndpoint): EndpointFormFields {
  const p = endpoint.params ?? {}
  const formats = endpointFormats(endpoint)
  return {
    name: endpoint.name,
    slug: endpoint.slug,
    description: endpoint.description ?? "",
    systemPrompt: endpoint.systemPrompt,
    connectionId: endpoint.connectionId,
    model: endpoint.model,
    temperature: str(p.temperature),
    maxTokens: str(p.maxTokens),
    topP: str(p.topP),
    stop: (p.stop ?? []).join("\n"),
    frequencyPenalty: str(p.frequencyPenalty),
    presencePenalty: str(p.presencePenalty),
    seed: str(p.seed),
    inputFormat: formats.input,
    outputFormat: formats.output,
    inputSchema: json(endpoint.inputSchema),
    outputSchema: json(endpoint.outputSchema),
    inputPerMillion: str(endpoint.pricing?.inputPerMillion),
    outputPerMillion: str(endpoint.pricing?.outputPerMillion),
  }
}

type NumberRule = { min: number; max: number; integer?: boolean }

/** Generation parameter fields, their bounds (as `AiGenerationParamsSchema`). */
export const PARAM_FIELDS = {
  temperature: { min: 0, max: 2 },
  maxTokens: { min: 1, max: 10_000_000, integer: true },
  topP: { min: 0, max: 1 },
  frequencyPenalty: { min: -2, max: 2 },
  presencePenalty: { min: -2, max: 2 },
  seed: {
    min: Number.MIN_SAFE_INTEGER,
    max: Number.MAX_SAFE_INTEGER,
    integer: true,
  },
} as const satisfies Record<string, NumberRule>

const PRICE_RULE: NumberRule = { min: 0, max: 1_000_000 }

type NumberResult = { value?: number; error?: string }

function parseNumber(text: string, rule: NumberRule): NumberResult {
  const raw = text.trim()
  if (!raw) return {}
  const n = Number(raw)
  if (!Number.isFinite(n)) return { error: "Must be a number" }
  if (rule.integer && !Number.isInteger(n)) {
    return { error: "Must be a whole number" }
  }
  if (n < rule.min || n > rule.max) {
    return rule.min === Number.MIN_SAFE_INTEGER
      ? { error: "Out of range" }
      : { error: `Between ${rule.min} and ${rule.max}` }
  }
  return { value: n }
}

export type EndpointFormResult =
  | { ok: true; value: EndpointConfigInput }
  | { ok: false; errors: EndpointFieldErrors }

/**
 * Form strings → the full configuration. Empty parameter fields are left
 * out (provider default); all empty → `params: null`. Empty schema text →
 * no schema; a schema on a `text` side is dropped (not validated, saved as
 * no schema). Pricing needs both prices or neither.
 */
export function parseEndpointForm(
  fields: EndpointFormFields
): EndpointFormResult {
  const errors: EndpointFieldErrors = {}

  const name = fields.name.trim()
  if (!name) errors.name = "Required"
  const slug = fields.slug.trim()
  if (!slug) errors.slug = "Required"
  const model = fields.model.trim()
  if (!model) errors.model = "Required"
  const connectionId = fields.connectionId.trim()
  if (!connectionId) errors.connectionId = "Pick a connection"

  const params: AiGenerationParams = {}
  for (const [key, rule] of Object.entries(PARAM_FIELDS) as [
    keyof typeof PARAM_FIELDS,
    NumberRule,
  ][]) {
    const { value, error } = parseNumber(fields[key], rule)
    if (error) errors[key] = error
    else if (value !== undefined) params[key] = value
  }
  const stop = fields.stop
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
  if (stop.length > 16) errors.stop = "At most 16 stop sequences"
  else if (stop.some((s) => s.length > 500)) {
    errors.stop = "Each stop sequence is at most 500 characters"
  } else if (stop.length > 0) params.stop = stop

  const schemas: Pick<EndpointConfigInput, "inputSchema" | "outputSchema"> = {
    inputSchema: null,
    outputSchema: null,
  }
  for (const [key, format] of [
    ["inputSchema", fields.inputFormat],
    ["outputSchema", fields.outputFormat],
  ] as const) {
    if (format !== "json") continue
    const parsed = parseSchemaText(fields[key])
    if (parsed.ok) schemas[key] = parsed.value
    else errors[key] = parsed.error
  }

  let pricing: AiPricing | null = null
  const input = parseNumber(fields.inputPerMillion, PRICE_RULE)
  const output = parseNumber(fields.outputPerMillion, PRICE_RULE)
  if (input.error) errors.inputPerMillion = input.error
  if (output.error) errors.outputPerMillion = output.error
  if (!input.error && !output.error) {
    if (input.value !== undefined && output.value !== undefined) {
      pricing = {
        inputPerMillion: input.value,
        outputPerMillion: output.value,
      }
    } else if (input.value !== undefined) {
      errors.outputPerMillion = "Enter both prices, or neither"
    } else if (output.value !== undefined) {
      errors.inputPerMillion = "Enter both prices, or neither"
    }
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors }
  const description = fields.description.trim()
  return {
    ok: true,
    value: {
      name,
      slug,
      description: description || null,
      systemPrompt: fields.systemPrompt,
      connectionId,
      model,
      params: Object.keys(params).length > 0 ? params : null,
      inputFormat: fields.inputFormat,
      outputFormat: fields.outputFormat,
      ...schemas,
      pricing,
    },
  }
}

/** First path segment(s) of a service error detail → form field. */
function fieldOfPath(path: string): EndpointField | null {
  const [head, sub] = path.split(".")
  switch (head) {
    case "name":
    case "slug":
    case "description":
    case "systemPrompt":
    case "connectionId":
    case "model":
    case "inputFormat":
    case "outputFormat":
    case "inputSchema":
    case "outputSchema":
      return head
    case "params":
      return sub && (sub in PARAM_FIELDS || sub === "stop")
        ? (sub as EndpointField)
        : "temperature"
    case "pricing":
      return sub === "outputPerMillion" ? "outputPerMillion" : "inputPerMillion"
    default:
      return null
  }
}

/**
 * Service error → messages per form field (shown inline), plus whether
 * anything was left over for the general error banner. JSON Schema errors
 * arrive as `inputSchema.<pointer>` / `outputSchema.<pointer>` details; a
 * taken slug is a `conflict` with `details.slug`.
 */
export function endpointErrorFields(error: ErrorInfo | null): {
  fields: EndpointFieldErrors
  unmatched: boolean
} {
  const fields: EndpointFieldErrors = {}
  if (!error) return { fields, unmatched: false }
  if (error.code === "conflict") {
    const details = error.details as { slug?: unknown } | undefined
    if (details && typeof details.slug === "string") {
      fields.slug = error.message
      return { fields, unmatched: false }
    }
    return { fields, unmatched: true }
  }
  if (!Array.isArray(error.details) || error.details.length === 0) {
    return { fields, unmatched: true }
  }
  let unmatched = false
  for (const detail of error.details as {
    path?: unknown
    message?: unknown
  }[]) {
    const path = typeof detail?.path === "string" ? detail.path : ""
    const message =
      typeof detail?.message === "string" ? detail.message : error.message
    const field = fieldOfPath(path)
    if (!field) {
      unmatched = true
      continue
    }
    const pointer = path.slice(field.length + 1)
    const text =
      (field === "inputSchema" || field === "outputSchema") && pointer
        ? `${pointer}: ${message}`
        : message
    fields[field] = fields[field] ? `${fields[field]}; ${text}` : text
  }
  return { fields, unmatched }
}
