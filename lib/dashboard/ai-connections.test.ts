import { describe, expect, it } from "vitest"

import {
  aiConnectionFormInput,
  headersToText,
  parseHeaderLines,
} from "./ai-connections"

const fields = {
  name: " OpenRouter ",
  baseUrl: " https://openrouter.ai/api/v1 ",
  apiKey: "",
  removeApiKey: false,
  headers: "HTTP-Referer: https://x.test\n\nX-Title:  MCPocket ",
}

describe("AI connection form", () => {
  it("parses header lines and round-trips them", () => {
    const parsed = parseHeaderLines(fields.headers)
    expect(parsed).toEqual({
      ok: true,
      headers: { "HTTP-Referer": "https://x.test", "X-Title": "MCPocket" },
    })
    if (parsed.ok) {
      expect(parseHeaderLines(headersToText(parsed.headers))).toEqual(parsed)
    }
    expect(parseHeaderLines("no colon here")).toMatchObject({ ok: false })
  })

  it("keeps the stored key unless a new one is typed or removal is asked", () => {
    expect(aiConnectionFormInput(fields, true)).toEqual({
      ok: true,
      input: {
        name: "OpenRouter",
        baseUrl: "https://openrouter.ai/api/v1",
        headers: { "HTTP-Referer": "https://x.test", "X-Title": "MCPocket" },
      },
    })
    expect(
      aiConnectionFormInput({ ...fields, apiKey: " sk-1 " }, true)
    ).toMatchObject({ input: { apiKey: "sk-1" } })
    expect(
      aiConnectionFormInput({ ...fields, removeApiKey: true }, true)
    ).toMatchObject({ input: { apiKey: null } })
    expect(
      aiConnectionFormInput({ ...fields, removeApiKey: true }, false)
    ).not.toHaveProperty("input.apiKey")
  })
})
