import { apiHandler } from "@mcpocket/core/api/handler"

type Params = { id: string }

/**
 * POST /api/ai/connections/{id}/test → 200 { data: { ok: true, durationMs,
 * models } | { ok: false, durationMs, error: { kind, status, message } } } —
 * calls the provider's `/models` (admin).
 */
export const POST = apiHandler<Params>(async ({ services, params }) => ({
  data: await services.aiConnections.test(params.id),
}))
