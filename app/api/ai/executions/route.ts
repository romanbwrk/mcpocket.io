import { apiHandler, queryObject } from "@mcpocket/core/api/handler"

/**
 * GET /api/ai/executions?endpointId=<id|slug,…>&status=succeeded,failed
 *   &actor=&model=&from=&to=&q=&offset=&limit=
 * → page of executions (newest first) without `systemPrompt` /
 * `rawResponse`. Needs `read`; scoped keys only see executions of endpoints
 * in their scope (an out-of-scope `endpointId` is 404).
 */
export const GET = apiHandler(({ services, url }) =>
  services.aiExecutions.list(queryObject(url))
)
