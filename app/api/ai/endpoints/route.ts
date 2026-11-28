import {
  apiHandler,
  created,
  queryObject,
  readJsonBody,
} from "@mcpocket/core/api/handler"

/**
 * GET /api/ai/endpoints?folderId=<id|null>&connectionId=&offset=&limit=
 * (`null` = top-level endpoints). Needs `read`; scoped keys see their scope.
 */
export const GET = apiHandler(({ services, url }) =>
  services.aiEndpoints.list(queryObject(url))
)

/**
 * POST /api/ai/endpoints { folderId?: id|null, name, slug?, description?,
 * systemPrompt?, connectionId, model, params?, inputSchema?, outputSchema?,
 * pricing? } → 201. Needs `structure:manage`.
 */
export const POST = apiHandler(async ({ services, request }) =>
  created({
    data: await services.aiEndpoints.create(await readJsonBody(request)),
  })
)
