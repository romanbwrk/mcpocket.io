import type { AiEndpoint, AiEndpointFormat } from "./schemas"

/**
 * Input / output formats of AI endpoints and the system prompt actually sent
 * to the model. Client-safe (no Node APIs): the dashboard editor renders the
 * same effective prompt the execution service sends.
 */

type FormatFields = Pick<
  AiEndpoint,
  "inputFormat" | "outputFormat" | "outputSchema"
>

export type EndpointFormats = {
  input: AiEndpointFormat
  output: AiEndpointFormat
}

/**
 * Effective formats of an endpoint. Stored formats win; endpoints saved
 * before formats existed default to input `json`, and output `json` when
 * they have an output schema, else `text` — exactly how they behaved.
 */
export function endpointFormats(endpoint: FormatFields): EndpointFormats {
  return {
    input: endpoint.inputFormat ?? "json",
    output:
      endpoint.outputFormat ??
      (endpoint.outputSchema !== undefined ? "json" : "text"),
  }
}

/** Behaviour rules appended to every endpoint's system prompt. */
export const ENDPOINT_RESPONSE_RULES = [
  "You are called as an automated API endpoint by a program, not chatting with a person.",
  "- Respond with the final result immediately.",
  "- Never ask clarifying or follow-up questions, and never ask for more information or confirmation. If the input is ambiguous or incomplete, make reasonable assumptions and still answer.",
  "- No greetings, preamble, explanations or closing remarks.",
].join("\n")

/** The format line of the appended rules (with the output schema, if any). */
export function outputFormatRule(
  endpoint: Pick<AiEndpoint, "inputFormat" | "outputFormat" | "outputSchema">
): string {
  if (endpointFormats(endpoint).output === "text") {
    return "- Respond in plain text only."
  }
  const line =
    "- Respond with a single valid JSON value only, no markdown code fences or extra text."
  return endpoint.outputSchema
    ? `${line} It must match this JSON Schema:\n${JSON.stringify(endpoint.outputSchema)}`
    : line
}

/** The rules block appended to the endpoint's own system prompt. */
export function endpointRulesBlock(
  endpoint: Pick<AiEndpoint, "inputFormat" | "outputFormat" | "outputSchema">
): string {
  return `${ENDPOINT_RESPONSE_RULES}\n${outputFormatRule(endpoint)}`
}

/**
 * The system message sent on every execution: the endpoint's system prompt
 * (when not blank), a blank line, then the appended rules (answer at once,
 * never ask back, no chatter, plus the output format).
 */
export function buildSystemPrompt(
  endpoint: Pick<
    AiEndpoint,
    "systemPrompt" | "inputFormat" | "outputFormat" | "outputSchema"
  >
): string {
  const rules = endpointRulesBlock(endpoint)
  const own = endpoint.systemPrompt.trimEnd()
  return own.trim() ? `${own}\n\n${rules}` : rules
}

/**
 * JSON output of a model: parsed as is, or — when the whole text is a
 * single markdown code fence (```json … ```) — its contents. Throws
 * `SyntaxError` when neither is JSON.
 */
export function parseJsonOutput(content: string): unknown {
  try {
    return JSON.parse(content)
  } catch (error) {
    const fenced = /^\s*```[\w-]*[^\S\n]*\n([\s\S]*?)\n?[^\S\n]*```\s*$/.exec(
      content
    )
    if (!fenced) throw error
    return JSON.parse(fenced[1])
  }
}
