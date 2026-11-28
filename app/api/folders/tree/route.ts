import { apiHandler } from "@mcpocket/core/api/handler"

/**
 * GET /api/folders/tree — full nested hierarchy (nodes carry `tubes` and
 * `endpoints`) + the top-level leaves (`rootTubes`, `rootEndpoints`)
 */
export const GET = apiHandler(async ({ services }) => {
  const { folders, tubes, endpoints } = await services.folders.hierarchy()
  return { data: folders, rootTubes: tubes, rootEndpoints: endpoints }
})
