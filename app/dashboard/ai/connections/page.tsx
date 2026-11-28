import { AiConnectionsPanel } from "@/components/dashboard/ai-connections-panel"
import { getUserServices } from "@/lib/auth/server"
import {
  ENCRYPTION_KEY_ENV,
  encryptionKeyFromEnv,
} from "@mcpocket/core/ai/secret-box"

export const metadata = { title: "AI connections" }

/** Why connections cannot be saved right now, if anything. */
function encryptionProblem(): string | null {
  try {
    return encryptionKeyFromEnv()
      ? null
      : `${ENCRYPTION_KEY_ENV} is not set: connections cannot be created and stored API keys cannot be used until it is.`
  } catch (error) {
    return (error as Error).message
  }
}

/**
 * AI provider connections (ai-endpoints/02): OpenAI-compatible base URL +
 * API key (encrypted at rest, shown masked) + extra headers, with a
 * "test connection" probe. Everything goes through `services.aiConnections`
 * (admin, audited).
 */
export default async function AiConnectionsPage() {
  const services = await getUserServices()
  const connections = await services.aiConnections.list()
  const problem = encryptionProblem()

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">AI connections</h1>
        <p className="text-xs text-muted-foreground">
          Provider connections used by AI endpoints: any OpenAI-compatible API
          (OpenRouter, OpenAI, Groq, Together, Ollama, vLLM, …). One API key
          serves many endpoints and is rotated here. Keys are encrypted at rest
          with <code>{ENCRYPTION_KEY_ENV}</code> and never shown again.
          {problem && <strong className="text-destructive"> {problem}</strong>}
        </p>
      </div>
      <AiConnectionsPanel connections={connections} />
    </div>
  )
}
