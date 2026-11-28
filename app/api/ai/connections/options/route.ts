import { apiHandler } from "@mcpocket/core/api/handler"

/**
 * GET /api/ai/connections/options — `{ id, name, adapter }` of every
 * connection, for picking one in an endpoint (`structure:manage`, not admin).
 */
export const GET = apiHandler(async ({ services }) => ({
  data: await services.aiConnections.options(),
}))
