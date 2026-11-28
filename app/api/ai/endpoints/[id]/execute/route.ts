import { apiHandler, readJsonBody } from "@mcpocket/core/api/handler"
import { MAX_EXECUTION_BODY_BYTES } from "@mcpocket/core/services"

/** `id` is the endpoint's id or its slug. */
type Params = { id: string }

/**
 * POST /api/ai/endpoints/{id|slug}/execute { input? }
 * → { data: { executionId, endpointId, status, result, model, finishReason,
 *   usage, cost, costSource, durationMs } }
 *
 * Needs `endpoints:execute`; the API key's rate limit applies. Every call is
 * recorded as an execution; errors carry `details.executionId`: 400
 * (input schema, `details.issues`), 502 `provider_error` (provider failure
 * or output not matching the output schema), 504 `provider_timeout`.
 */
export const POST = apiHandler<Params>(
  async ({ services, params, request }) => ({
    data: await services.aiExecutions.execute(
      params.id,
      await readJsonBody(request, { maxBytes: MAX_EXECUTION_BODY_BYTES }),
      { signal: request.signal }
    ),
  })
)
