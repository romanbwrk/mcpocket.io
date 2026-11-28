"use server"

import { revalidatePath } from "next/cache"

import { getUserServices } from "@/lib/auth/server"
import type { ActionResult } from "@/lib/dashboard/explorer"
import type {
  AiConnectionTestResult,
  AiConnectionView,
} from "@mcpocket/core/services/ai-connections"
import type { Services } from "@mcpocket/core/services"
import { normalizeError } from "@mcpocket/core/services/errors"

/**
 * AI provider connections (ai-endpoints/02). Same pattern as the webhooks
 * page: session check → the admin's services (`access:manage`, audited) →
 * ActionResult. API keys go in, never come back out (masked only).
 */
async function run<T>(
  fn: (services: Services) => Promise<T>,
  revalidate = true
): Promise<ActionResult<T>> {
  const services = await getUserServices()
  try {
    const data = await fn(services)
    if (revalidate) revalidatePath("/dashboard/ai/connections")
    return { ok: true, data }
  } catch (error) {
    return { ok: false, error: normalizeError(error) }
  }
}

/** `{ name, baseUrl, apiKey?, headers? }` */
export async function createAiConnectionAction(
  input: unknown
): Promise<ActionResult<AiConnectionView>> {
  return run((s) => s.aiConnections.create(input))
}

/** `{ name?, baseUrl?, apiKey? (omit = keep, null = remove), headers? }` */
export async function updateAiConnectionAction(
  id: string,
  input: unknown
): Promise<ActionResult<AiConnectionView>> {
  return run((s) => s.aiConnections.update(id, input))
}

export async function deleteAiConnectionAction(
  id: string
): Promise<ActionResult<undefined>> {
  return run(async (s) => {
    await s.aiConnections.delete(id)
    return undefined
  })
}

/** Calls the provider's `/models`; failures come back as `{ ok: false, error }` data. */
export async function testAiConnectionAction(
  id: string
): Promise<ActionResult<AiConnectionTestResult>> {
  return run((s) => s.aiConnections.test(id), false)
}
