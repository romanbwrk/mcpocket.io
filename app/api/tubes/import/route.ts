import { apiHandler, created, readJsonBody } from "@mcpocket/core/api/handler"
import { MAX_TUBE_IMPORT_BYTES } from "@mcpocket/core/services"

/**
 * POST /api/tubes/import
 * { data: <tube export document>, name?, folderId?: id|null, includeItems? }
 * → 201 { data: { tube, items, skippedNextTubes } }
 */
export const POST = apiHandler(async ({ services, request }) =>
  created({
    data: await services.tubes.import(
      await readJsonBody(request, { maxBytes: MAX_TUBE_IMPORT_BYTES })
    ),
  })
)
