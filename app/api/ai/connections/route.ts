import { apiHandler, created, readJsonBody } from "@mcpocket/core/api/handler"

/** GET /api/ai/connections — every provider connection, API keys masked. Admin only. */
export const GET = apiHandler(async ({ services }) => ({
  data: await services.aiConnections.list(),
}))

/**
 * POST /api/ai/connections { name, baseUrl, apiKey?, headers?, adapter? }
 * → 201 { data: AiConnection } (key masked). 409 while
 * MCPOCKET_ENCRYPTION_KEY is unset. Admin only.
 */
export const POST = apiHandler(async ({ services, request }) =>
  created({
    data: await services.aiConnections.create(await readJsonBody(request)),
  })
)
