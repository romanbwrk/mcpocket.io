import { apiHandler, queryObject } from "@mcpocket/core/api/handler"

/** `id` is the endpoint's id or its slug. */
type Params = { id: string }

/**
 * GET /api/ai/endpoints/{id|slug}/executions?status=&actor=&model=&from=&to=
 *   &q=&offset=&limit=
 * → the endpoint's executions, like `GET /api/ai/executions?endpointId=`.
 */
export const GET = apiHandler<Params>(({ services, params, url }) =>
  services.aiExecutions.list({ ...queryObject(url), endpointId: params.id })
)
