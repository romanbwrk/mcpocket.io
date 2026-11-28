import type { AiExecution } from "./schemas"

/** Max characters of an execution's search text (input + result + error). */
export const MAX_EXECUTION_SEARCH_TEXT = 20_000

function collect(value: unknown, out: string[], depth = 0): void {
  if (value === null || value === undefined || depth > 50) return
  if (typeof value === "string") out.push(value)
  else if (typeof value === "number" || typeof value === "boolean") {
    out.push(String(value))
  } else if (Array.isArray(value)) {
    for (const v of value) collect(v, out, depth + 1)
  } else if (typeof value === "object") {
    for (const v of Object.values(value)) collect(v, out, depth + 1)
  }
}

/**
 * Lower-cased text an execution is found by (ai-endpoints/05 text search):
 * every string / number / boolean of its input and result, plus the error
 * message, newline-separated and capped. Storage adapters index it (SQLite
 * column, Mongo field) or compute it on the fly (JSON); a search matches
 * when the lower-cased query is a substring of it.
 */
export function executionSearchText(
  execution: Pick<AiExecution, "input" | "result" | "error">
): string {
  const parts: string[] = []
  collect(execution.input, parts)
  collect(execution.result, parts)
  if (execution.error) parts.push(execution.error.message)
  return parts.join("\n").toLowerCase().slice(0, MAX_EXECUTION_SEARCH_TEXT)
}

/** Normalised search needle (`undefined` when blank). */
export function executionSearchNeedle(
  text: string | undefined
): string | undefined {
  const needle = text?.trim().toLowerCase()
  return needle ? needle : undefined
}
