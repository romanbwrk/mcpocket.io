import { apiHandler, noContent, readJsonBody } from "@mcpocket/core/api/handler"

type Params = { id: string }

/** GET /api/ai/connections/{id} (admin; key masked) */
export const GET = apiHandler<Params>(async ({ services, params }) => ({
  data: await services.aiConnections.get(params.id),
}))

/** PATCH /api/ai/connections/{id} { name?, baseUrl?, apiKey?, headers?, adapter? } (admin; omitted apiKey = keep, null = remove) */
export const PATCH = apiHandler<Params>(
  async ({ services, params, request }) => ({
    data: await services.aiConnections.update(
      params.id,
      await readJsonBody(request)
    ),
  })
)

/** DELETE /api/ai/connections/{id} — 409 with dependent counts while endpoints use it (admin) */
export const DELETE = apiHandler<Params>(async ({ services, params }) => {
  await services.aiConnections.delete(params.id)
  return noContent()
})
