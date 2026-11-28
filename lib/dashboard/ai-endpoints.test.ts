import { describe, expect, it } from "vitest"

import type { AiEndpoint } from "@mcpocket/core/domain/schemas"

import {
  activeEndpointId,
  endpointErrorFields,
  endpointFormFields,
  parseEndpointForm,
} from "./ai-endpoints"

const endpoint: AiEndpoint = {
  id: "0b6f7c7e-3f7a-4c39-9a3f-1d2c3b4a5e6f",
  folderId: null,
  name: "Summarize",
  slug: "summarize",
  description: "Short summary",
  systemPrompt: "You summarize.",
  connectionId: "7f0c2e1a-9b8d-4c6e-8f1a-2b3c4d5e6f70",
  model: "openai/gpt-4o-mini",
  params: { temperature: 0.2, maxTokens: 500, stop: ["END", "###"] },
  inputSchema: { type: "object", required: ["text"] },
  pricing: { inputPerMillion: 0.15, outputPerMillion: 0.6 },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
}

describe("AI endpoint form", () => {
  it("round-trips a stored endpoint through the form", () => {
    const fields = endpointFormFields(endpoint)
    expect(fields).toMatchObject({
      temperature: "0.2",
      maxTokens: "500",
      topP: "",
      stop: "END\n###",
      inputFormat: "json",
      outputFormat: "text",
      outputSchema: "",
      inputPerMillion: "0.15",
    })
    expect(parseEndpointForm(fields)).toEqual({
      ok: true,
      value: {
        name: "Summarize",
        slug: "summarize",
        description: "Short summary",
        systemPrompt: "You summarize.",
        connectionId: endpoint.connectionId,
        model: "openai/gpt-4o-mini",
        params: endpoint.params,
        inputFormat: "json",
        outputFormat: "text",
        inputSchema: endpoint.inputSchema,
        outputSchema: null,
        pricing: endpoint.pricing,
      },
    })
  })

  it("clears optional parts that are left empty", () => {
    const fields = {
      ...endpointFormFields(endpoint),
      description: "  ",
      temperature: "",
      maxTokens: "",
      stop: "\n \n",
      inputSchema: " ",
      inputPerMillion: "",
      outputPerMillion: "",
    }
    expect(parseEndpointForm(fields)).toMatchObject({
      ok: true,
      value: {
        description: null,
        params: null,
        inputSchema: null,
        pricing: null,
      },
    })
  })

  it("reports invalid fields locally", () => {
    const result = parseEndpointForm({
      ...endpointFormFields(endpoint),
      name: " ",
      connectionId: "",
      temperature: "3",
      maxTokens: "1.5",
      seed: "abc",
      outputFormat: "json",
      outputSchema: "[1]",
      inputSchema: "{ nope",
      inputPerMillion: "1",
      outputPerMillion: "",
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors).toMatchObject({
      name: "Required",
      connectionId: "Pick a connection",
      temperature: "Between 0 and 2",
      maxTokens: "Must be a whole number",
      seed: "Must be a number",
      outputSchema: "The schema must be a JSON object",
      outputPerMillion: "Enter both prices, or neither",
    })
    expect(result.errors.inputSchema).toBeTruthy()
  })

  it("defaults formats like the service and drops schemas of text sides", () => {
    // Stored before formats existed: output json because of the schema.
    expect(
      endpointFormFields({ ...endpoint, outputSchema: { type: "object" } })
    ).toMatchObject({ inputFormat: "json", outputFormat: "json" })
    expect(
      endpointFormFields({ ...endpoint, inputFormat: "text" })
    ).toMatchObject({ inputFormat: "text", outputFormat: "text" })
    // A schema left on a text side is neither validated nor saved.
    const result = parseEndpointForm({
      ...endpointFormFields(endpoint),
      inputFormat: "text",
      inputSchema: "{ not json",
      outputFormat: "text",
      outputSchema: '{ "type": "object" }',
    })
    expect(result).toMatchObject({
      ok: true,
      value: {
        inputFormat: "text",
        outputFormat: "text",
        inputSchema: null,
        outputSchema: null,
      },
    })
  })

  it("maps service errors to the fields they belong to", () => {
    expect(
      endpointErrorFields({
        code: "validation_error",
        message: "outputSchema is not a valid JSON Schema",
        details: [
          {
            path: "outputSchema.properties.x.type",
            message: "must be equal to one of the allowed values",
          },
          { path: "params.topP", message: "Too big" },
          { path: "connectionId", message: "Unknown AI connection" },
        ],
      })
    ).toEqual({
      fields: {
        outputSchema:
          "properties.x.type: must be equal to one of the allowed values",
        topP: "Too big",
        connectionId: "Unknown AI connection",
      },
      unmatched: false,
    })
    expect(
      endpointErrorFields({
        code: "conflict",
        message: 'The slug "a" is already in use',
        details: { slug: "a" },
      })
    ).toEqual({
      fields: { slug: 'The slug "a" is already in use' },
      unmatched: false,
    })
    expect(endpointErrorFields({ code: "forbidden", message: "nope" })).toEqual(
      { fields: {}, unmatched: true }
    )
    expect(endpointErrorFields(null)).toEqual({ fields: {}, unmatched: false })
  })

  it("reads the selected endpoint from the path", () => {
    expect(activeEndpointId(`/dashboard/endpoints/${endpoint.id}`)).toBe(
      endpoint.id
    )
    expect(
      activeEndpointId(`/dashboard/endpoints/${endpoint.id}/history`)
    ).toBe(endpoint.id)
    expect(activeEndpointId("/dashboard/tubes/x")).toBeNull()
  })
})
