import { apiHandler } from "@mcpocket/core/api/handler"

type Params = { id: string }

/**
 * GET /api/ai/executions/{id} → the execution with every recorded detail
 * (system-prompt snapshot, raw provider response, …). Needs `read`; 404 when
 * its endpoint is outside the key's scope.
 */
export const GET = apiHandler<Params>(async ({ services, params }) => ({
  data: await services.aiExecutions.get(params.id),
}))
