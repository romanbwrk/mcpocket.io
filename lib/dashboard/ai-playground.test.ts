import { describe, expect, it } from "vitest"

import {
  changedEndpointFields,
  describeChangedFields,
  errorExecutionId,
  executionHref,
  formatCost,
  formatDuration,
  playgroundErrorView,
  playgroundHref,
} from "./ai-playground"
import { endpointFormFields } from "./ai-endpoints"
import type { AiEndpoint } from "@mcpocket/core/domain/schemas"

describe("playground links", () => {
  it("builds the playground and execution URLs", () => {
    expect(playgroundHref("e1")).toBe("/dashboard/endpoints/e1/playground")
    expect(executionHref("e1", "x-1")).toBe(
      "/dashboard/endpoints/e1/history?execution=x-1"
    )
  })
})

describe("playgroundErrorView", () => {
  it("invalid input: issues from details, execution id", () => {
    const error = {
      code: "validation_error" as const,
      message: "Input does not match the endpoint's input schema",
      details: {
        executionId: "x1",
        issues: [
          { path: "input/text", message: "must be string", keyword: "type" },
        ],
      },
    }
    expect(errorExecutionId(error)).toBe("x1")
    expect(playgroundErrorView(error)).toEqual({
      title: "Invalid input",
      message: "Input does not match the endpoint's input schema",
      issues: [{ path: "input/text", message: "must be string" }],
    })
  })

  it("plain validation errors (array details) have no execution", () => {
    const error = {
      code: "validation_error" as const,
      message: "Request validation failed",
      details: [{ path: "input", message: "Required" }],
    }
    expect(errorExecutionId(error)).toBeNull()
    expect(playgroundErrorView(error)).toMatchObject({
      title: "Validation failed",
      issues: [{ path: "input", message: "Required" }],
    })
  })

  it("provider errors by kind, timeouts, connection problems", () => {
    expect(
      playgroundErrorView({
        code: "provider_error",
        message: "bad key",
        details: { executionId: "x", kind: "http", status: 401 },
      }).title
    ).toBe("Provider error (HTTP 401)")
    expect(
      playgroundErrorView({
        code: "provider_error",
        message: "The output does not match the endpoint's output schema",
        details: {
          executionId: "x",
          kind: "invalid_output",
          issues: [{ path: "result/score", message: "must be number" }],
        },
      })
    ).toEqual({
      title: "Invalid output",
      message: "The output does not match the endpoint's output schema",
      issues: [{ path: "result/score", message: "must be number" }],
    })
    expect(
      playgroundErrorView({ code: "provider_timeout", message: "t" }).title
    ).toBe("Provider timed out")
    expect(
      playgroundErrorView({
        code: "conflict",
        message: "cannot decrypt",
        details: { executionId: "x" },
      }).title
    ).toBe("Connection problem")
  })
})

describe("formatting", () => {
  it("formats cost", () => {
    expect(formatCost(null)).toBe("—")
    expect(formatCost(0)).toBe("$0")
    expect(formatCost(0.0000225)).toBe("$0.0000225")
    expect(formatCost(0.012345)).toBe("$0.0123")
    expect(formatCost(1.5)).toBe("$1.50")
  })

  it("formats duration", () => {
    expect(formatDuration(undefined)).toBe("—")
    expect(formatDuration(850.4)).toBe("850 ms")
    expect(formatDuration(2345)).toBe("2.35 s")
    expect(formatDuration(65_000)).toBe("1 min 5 s")
  })
})

describe("changedEndpointFields", () => {
  it("lists differing fields with readable labels", () => {
    const saved = endpointFormFields({
      id: "e",
      folderId: null,
      name: "N",
      slug: "n",
      systemPrompt: "Hi",
      connectionId: "c",
      model: "m",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    } as AiEndpoint)
    expect(changedEndpointFields(saved, saved)).toEqual([])
    const changed = changedEndpointFields(saved, {
      ...saved,
      systemPrompt: "Hello",
      inputPerMillion: "1",
      outputPerMillion: "2",
    })
    expect(changed).toEqual([
      "systemPrompt",
      "inputPerMillion",
      "outputPerMillion",
    ])
    expect(describeChangedFields(changed)).toBe("system prompt, pricing")
    const formats = changedEndpointFields(saved, {
      ...saved,
      inputFormat: "text",
      outputFormat: "json",
    })
    expect(formats).toEqual(["inputFormat", "outputFormat"])
    expect(describeChangedFields(formats)).toBe("input format, output format")
  })
})
