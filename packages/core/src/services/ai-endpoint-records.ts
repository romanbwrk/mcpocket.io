import { actorToString, type Actor } from "../domain/actor"
import { endpointFormats } from "../domain/ai-endpoint-format"
import type { AiEndpoint } from "../domain/schemas"
import type { Repositories } from "../storage"

import type { ServiceContext } from "./context"
import { emit, endpointEvent } from "./events"

/**
 * Audit + event plumbing of AI endpoints (ai-endpoints/03), shared by the
 * endpoint service and the folder cascade (`LEAF_KIND_OPS.endpoint`). Kept
 * apart from `ai-endpoints.ts` so `leaves.ts` does not import the service
 * (which imports access control, which imports `leaves.ts`).
 */

export const AI_ENDPOINT_AUDIT_TARGET = "ai_endpoint"

/** Audit snapshot of an endpoint's configuration (no secrets in it). */
export const endpointAuditSnapshot = (e: AiEndpoint) => ({
  name: e.name,
  slug: e.slug,
  folderId: e.folderId,
  description: e.description ?? null,
  systemPrompt: e.systemPrompt,
  connectionId: e.connectionId,
  model: e.model,
  params: e.params ?? null,
  inputFormat: endpointFormats(e).input,
  outputFormat: endpointFormats(e).output,
  inputSchema: e.inputSchema ?? null,
  outputSchema: e.outputSchema ?? null,
  pricing: e.pricing ?? null,
})

/** Appends an `ai_endpoint.*` audit event (inside the caller's transaction). */
export async function auditEndpoint(
  ctx: ServiceContext,
  actor: Actor,
  repos: Repositories,
  event: {
    action: "created" | "updated" | "deleted"
    endpointId: string
    oldValue?: unknown
    newValue?: unknown
    at: string
  }
): Promise<void> {
  const { action, endpointId, at, oldValue, newValue } = event
  await repos.audit.append({
    id: ctx.newId(),
    action: `ai_endpoint.${action}`,
    targetType: AI_ENDPOINT_AUDIT_TARGET,
    targetId: endpointId,
    ...(oldValue !== undefined && { oldValue }),
    ...(newValue !== undefined && { newValue }),
    actor: actorToString(actor),
    createdAt: at,
  })
}

/**
 * Deletes an endpoint with everything belonging to it (its execution
 * history), audits it and emits `endpoint.deleted`. No permission checks
 * (callers do them).
 */
export async function deleteEndpointCascade(
  ctx: ServiceContext,
  actor: Actor,
  repos: Repositories,
  endpoint: AiEndpoint,
  at: string
): Promise<void> {
  await repos.aiExecutions.deleteByEndpoint(endpoint.id)
  await repos.aiEndpoints.delete(endpoint.id)
  await auditEndpoint(ctx, actor, repos, {
    action: "deleted",
    endpointId: endpoint.id,
    oldValue: endpointAuditSnapshot(endpoint),
    at,
  })
  emit(ctx, endpointEvent(actor, "endpoint.deleted", endpoint, at))
}
