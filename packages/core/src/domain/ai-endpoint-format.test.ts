import { describe, expect, it } from "vitest"

import {
  buildSystemPrompt,
  ENDPOINT_RESPONSE_RULES,
  endpointFormats,
  parseJsonOutput,
} from "./ai-endpoint-format"

describe("endpointFormats", () => {
  it("uses the stored formats", () => {
    expect(
      endpointFormats({
        inputFormat: "text",
        outputFormat: "json",
        outputSchema: undefined,
      })
    ).toEqual({ input: "text", output: "json" })
  })
  it("defaults like endpoints before formats existed", () => {
    expect(endpointFormats({})).toEqual({ input: "json", output: "text" })
    expect(endpointFormats({ outputSchema: { type: "object" } })).toEqual({
      input: "json",
      output: "json",
    })
  })
})

describe("buildSystemPrompt", () => {
  it("appends the rules to the endpoint's own prompt", () => {
    expect(
      buildSystemPrompt({ systemPrompt: "Summarize the ticket.\n\n" })
    ).toBe(
      `Summarize the ticket.\n\n${ENDPOINT_RESPONSE_RULES}\n- Respond in plain text only.`
    )
  })
  it("is only the rules without an own prompt", () => {
    expect(buildSystemPrompt({ systemPrompt: "  \n" })).toBe(
      `${ENDPOINT_RESPONSE_RULES}\n- Respond in plain text only.`
    )
  })
  it("never lets the model ask back", () => {
    const prompt = buildSystemPrompt({ systemPrompt: "" })
    expect(prompt).toContain("automated API endpoint")
    expect(prompt).toContain("Respond with the final result immediately")
    expect(prompt).toContain("Never ask clarifying or follow-up questions")
    expect(prompt).toContain("make reasonable assumptions and still answer")
    expect(prompt).toContain("No greetings, preamble")
  })
  it("asks for JSON, with the output schema when there is one", () => {
    const json = buildSystemPrompt({ systemPrompt: "X", outputFormat: "json" })
    expect(json).toMatch(
      /- Respond with a single valid JSON value only, no markdown code fences or extra text\.$/
    )
    const schema = { type: "object", required: ["label"] }
    expect(
      buildSystemPrompt({ systemPrompt: "X", outputSchema: schema })
    ).toMatch(
      /It must match this JSON Schema:\n\{"type":"object","required":\["label"\]\}$/
    )
  })
})

describe("parseJsonOutput", () => {
  it("parses plain JSON values", () => {
    expect(parseJsonOutput('{"a":1}')).toEqual({ a: 1 })
    expect(parseJsonOutput(" [1, 2] ")).toEqual([1, 2])
  })
  it("tolerates one surrounding markdown code fence", () => {
    expect(parseJsonOutput('```json\n{ "a": 1 }\n```')).toEqual({ a: 1 })
    expect(parseJsonOutput("\n```\n[true]\n```\n")).toEqual([true])
  })
  it("fails on anything else", () => {
    expect(() => parseJsonOutput("Sure! {}")).toThrow(SyntaxError)
    expect(() => parseJsonOutput("```json\nnope\n```")).toThrow(SyntaxError)
    expect(() =>
      parseJsonOutput('```json\n{"a":1}\n```\n```json\n{"b":2}\n```')
    ).toThrow(SyntaxError)
  })
})
