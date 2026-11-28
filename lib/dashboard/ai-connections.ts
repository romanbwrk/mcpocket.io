/**
 * Client-safe helpers for the AI connections page (ai-endpoints/02): form
 * fields → service input (the service validates everything again).
 */

/** Presets for the base URL field; any OpenAI-compatible URL works. */
export const AI_BASE_URL_PRESETS = [
  { label: "OpenRouter", url: "https://openrouter.ai/api/v1" },
  { label: "OpenAI", url: "https://api.openai.com/v1" },
  { label: "Groq", url: "https://api.groq.com/openai/v1" },
  { label: "Together", url: "https://api.together.xyz/v1" },
  { label: "Ollama (local)", url: "http://localhost:11434/v1" },
] as const

export type AiConnectionFormFields = {
  name: string
  baseUrl: string
  /** Empty: keep the stored key (edit) / no key (create). */
  apiKey: string
  /** Edit only: remove the stored key. */
  removeApiKey: boolean
  /** One `Name: value` per line. */
  headers: string
}

export function headersToText(headers: Record<string, string>): string {
  return Object.entries(headers)
    .map(([name, value]) => `${name}: ${value}`)
    .join("\n")
}

/** `Name: value` lines → record; blank lines are ignored. */
export function parseHeaderLines(
  text: string
):
  { ok: true; headers: Record<string, string> } | { ok: false; error: string } {
  const headers: Record<string, string> = {}
  for (const [index, raw] of text.split("\n").entries()) {
    const line = raw.trim()
    if (!line) continue
    const colon = line.indexOf(":")
    if (colon <= 0) {
      return {
        ok: false,
        error: `Header line ${index + 1}: expected "Name: value"`,
      }
    }
    headers[line.slice(0, colon).trim()] = line.slice(colon + 1).trim()
  }
  return { ok: true, headers }
}

/** Form fields → create (`editing` false) or update input. */
export function aiConnectionFormInput(
  fields: AiConnectionFormFields,
  editing: boolean
): { ok: true; input: Record<string, unknown> } | { ok: false; error: string } {
  const parsed = parseHeaderLines(fields.headers)
  if (!parsed.ok) return parsed
  const input: Record<string, unknown> = {
    name: fields.name.trim(),
    baseUrl: fields.baseUrl.trim(),
    headers: parsed.headers,
  }
  const apiKey = fields.apiKey.trim()
  if (apiKey) input.apiKey = apiKey
  else if (editing && fields.removeApiKey) input.apiKey = null
  return { ok: true, input }
}
