import { apiHandler, queryObject } from "@mcpocket/core/api/handler"
import { tubeExportFileName } from "@mcpocket/core/domain/tube-export"

type Params = { id: string }

/**
 * GET /api/tubes/{id}/export?includeItems=true|false&download=1
 * → tube export document (settings, instructions, memory, items with state).
 * `download=1` adds a `Content-Disposition: attachment` header.
 */
export const GET = apiHandler<Params>(async ({ services, params, url }) => {
  const { download, ...input } = queryObject(url)
  const data = await services.tubes.export(params.id, input)
  if (download !== "1" && download !== "true") return data
  return Response.json(data, {
    headers: {
      "Content-Disposition": `attachment; filename="${tubeExportFileName(data.tube.name)}"`,
    },
  })
})
