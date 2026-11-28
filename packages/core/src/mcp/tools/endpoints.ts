import { z } from "zod"

import { endpointFormats } from "../../domain/ai-endpoint-format"
import type { AiEndpoint, AiEndpointFormat } from "../../domain/schemas"
import {
  ExecuteAiEndpointInputSchema,
  ListAiEndpointsInputSchema,
} from "../../services"

import { defineTool } from "./define"

/** `{ id }` of an endpoint tool: the endpoint's id (UUID) or its slug. */
const EndpointRefArgSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .describe("The endpoint's id (UUID) or slug"),
})

/** Splits `{ id, ...rest }`; throws `ZodError` (→ validation_error) on a bad ref. */
function splitRef(args: Record<string, unknown>) {
  const { id, ...rest } = args
  return { ref: EndpointRefArgSchema.parse({ id }).id, rest }
}

/** What `list_endpoints` returns per endpoint (get_endpoint has the rest). */
export type EndpointSummary = Pick<
  AiEndpoint,
  "id" | "folderId" | "name" | "slug" | "description" | "model"
> & {
  /** Effective input format: `text` (a string) or `json`. */
  inputFormat: AiEndpointFormat
  /** Effective output format: `text` or `json`. */
  outputFormat: AiEndpointFormat
  hasInputSchema: boolean
  hasOutputSchema: boolean
}

export function summarizeEndpoint(endpoint: AiEndpoint): EndpointSummary {
  const formats = endpointFormats(endpoint)
  return {
    id: endpoint.id,
    folderId: endpoint.folderId,
    name: endpoint.name,
    slug: endpoint.slug,
    ...(endpoint.description !== undefined && {
      description: endpoint.description,
    }),
    model: endpoint.model,
    inputFormat: formats.input,
    outputFormat: formats.output,
    hasInputSchema: endpoint.inputSchema !== undefined,
    hasOutputSchema: endpoint.outputSchema !== undefined,
  }
}

/**
 * AI endpoint tools (ai-endpoints/06): find, describe and call configured
 * LLM calls. Same services as REST `/api/ai/endpoints`, so validation,
 * permissions, scope (out of scope → not_found) and the recorded execution
 * (actor = this MCP session's caller) are identical.
 */
export const endpointTools = [
  defineTool({
    name: "list_endpoints",
    capability: "read",
    title: "List AI endpoints",
    description:
      "List AI endpoints (configured LLM calls; paginated, oldest first), optionally only those directly inside folderId (null = top-level endpoints) and/or using connectionId. Returns { data: [{ id, folderId, name, slug, description?, model, inputFormat, outputFormat, hasInputSchema, hasOutputSchema }], page: { offset, limit, total } }. inputFormat text = execute_endpoint input is a string; json = any JSON value (see the inputSchema). outputFormat text = the result is a string; json = a parsed JSON value. Call get_endpoint for an endpoint's input/output schemas before executing it.",
    input: ListAiEndpointsInputSchema,
    annotations: { readOnlyHint: true },
    run: async (services, args) => {
      const page = await services.aiEndpoints.list(args)
      return { ...page, data: page.data.map(summarizeEndpoint) }
    },
  }),
  defineTool({
    name: "get_endpoint",
    capability: "read",
    title: "Describe AI endpoint",
    description:
      "Describe one AI endpoint by id or slug: name, description, system prompt, model, generation params, inputFormat / outputFormat (text or json; absent = input json, output json when there is an outputSchema else text), inputSchema (JSON Schema the execute_endpoint input must satisfy; json input only; absent = any JSON) and outputSchema (JSON Schema of the JSON result; json output only). Returns { data: Endpoint }.",
    input: EndpointRefArgSchema,
    annotations: { readOnlyHint: true },
    run: async (services, args) => ({
      data: await services.aiEndpoints.get(splitRef(args).ref),
    }),
  }),
  defineTool({
    name: "execute_endpoint",
    capability: "endpoints:execute",
    title: "Execute AI endpoint",
    description:
      "Call an AI endpoint (by id or slug) with input. For an endpoint with inputFormat text the input must be a string (the text sent to the model); for inputFormat json it is any JSON value (default {}), validated against the endpoint's inputSchema and sent to its model after the system prompt (a string as-is, anything else as JSON). Every call — successful or failed — is recorded as an execution with you as the caller. Returns { data: { executionId, endpointId, status: \"succeeded\", result (outputFormat json: the parsed JSON value; text: the generated text), model, finishReason, usage, cost, costSource, durationMs } }. Errors carry details.executionId: validation_error (input is not a string for a text endpoint, or does not match the schema; details.issues), provider_error (the provider failed or its output broke the outputSchema), provider_timeout, conflict (the endpoint's connection is unusable).",
    input: EndpointRefArgSchema.extend(ExecuteAiEndpointInputSchema.shape),
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    run: async (services, args, { signal } = {}) => {
      const { ref, rest } = splitRef(args)
      return {
        data: await services.aiExecutions.execute(ref, rest, { signal }),
      }
    },
  }),
]
