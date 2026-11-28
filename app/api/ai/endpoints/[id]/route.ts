import { apiHandler, noContent, readJsonBody } from "@mcpocket/core/api/handler"

/** `id` is the endpoint's id or its slug. */
type Params = { id: string }

/** GET /api/ai/endpoints/{id|slug} */
export const GET = apiHandler<Params>(async ({ services, params }) => ({
  data: await services.aiEndpoints.get(params.id),
}))

/**
 * PATCH /api/ai/endpoints/{id|slug}
 * { name?, slug?, description?: string|null, systemPrompt?, connectionId?,
 *   model?, params?: object|null, inputSchema?: object|null,
 *   outputSchema?: object|null, pricing?: object|null, folderId? }
 * — moving = folderId
 */
export const PATCH = apiHandler<Params>(
  async ({ services, params, request }) => ({
    data: await services.aiEndpoints.update(
      params.id,
      await readJsonBody(request)
    ),
  })
)

/** DELETE /api/ai/endpoints/{id|slug} */
export const DELETE = apiHandler<Params>(async ({ services, params }) => {
  await services.aiEndpoints.delete(params.id)
  return noContent()
})
