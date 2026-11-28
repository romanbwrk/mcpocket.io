import { describe, expect, it } from "vitest"

import {
  EMPTY_HISTORY_QUERY,
  executionErrorTitle,
  formatTokens,
  historyFilterCount,
  historyHref,
  historyListInput,
  historySearch,
  parseHistoryQuery,
} from "./ai-history"
import { executionHref } from "./ai-playground"

const ID = "0b9f5a52-3f43-4c1e-9f0e-8a1c2b3d4e5f"

describe("parseHistoryQuery", () => {
  it("parses every filter in the REST format", () => {
    const query = parseHistoryQuery({
      endpointId: "a,b",
      status: ["failed", "succeeded,bogus"],
      actor: " user:admin ",
      model: "openai/gpt-4o-mini",
      from: "2026-11-01",
      to: "2026-11-28T10:00:00Z",
      q: "hello",
      page: "3",
      limit: "50",
      execution: ID,
    })
    expect(query).toEqual({
      endpointId: ["a", "b"],
      status: ["succeeded", "failed"],
      actor: "user:admin",
      model: "openai/gpt-4o-mini",
      from: "2026-11-01",
      to: "2026-11-28T10:00:00Z",
      q: "hello",
      page: 3,
      limit: 50,
      execution: ID,
    })
  })

  it("drops malformed values", () => {
    const query = parseHistoryQuery(
      new URLSearchParams(
        "status=nope&from=yesterday&to=2026-13-45&page=-1&limit=7&execution=x&q=%20"
      )
    )
    expect(query).toEqual({
      ...EMPTY_HISTORY_QUERY,
      actor: undefined,
      model: undefined,
      from: undefined,
      to: undefined,
      q: undefined,
      execution: undefined,
    })
  })
})

describe("historyHref", () => {
  const base = parseHistoryQuery({ status: "failed", page: "2", execution: ID })

  it("round-trips through the URL", () => {
    expect(parseHistoryQuery(new URLSearchParams(historySearch(base)))).toEqual(
      base
    )
  })

  it("resets the page on filter and page-size changes", () => {
    expect(historyHref("/p", base, { q: "x" })).toBe(
      `/p?status=failed&q=x&execution=${ID}`
    )
    expect(historyHref("/p", base, { limit: 100 })).toBe(
      `/p?status=failed&limit=100&execution=${ID}`
    )
  })

  it("opens and closes the inspector without touching the page", () => {
    expect(historyHref("/p", base, { execution: undefined })).toBe(
      "/p?status=failed&page=2"
    )
    expect(historySearch(base, { withExecution: false })).toBe(
      "status=failed&page=2"
    )
  })

  it("omits defaults", () => {
    expect(historyHref("/p", EMPTY_HISTORY_QUERY)).toBe("/p")
  })

  it("matches the playground's execution link", () => {
    const href = executionHref("ep-1", ID)
    const [path, search] = href.split("?")
    expect(path).toBe("/dashboard/endpoints/ep-1/history")
    expect(parseHistoryQuery(new URLSearchParams(search)).execution).toBe(ID)
  })
})

describe("historyListInput", () => {
  it("maps the view state to the service input", () => {
    const query = parseHistoryQuery({
      endpointId: "a",
      status: "failed",
      actor: "user:admin",
      from: "2026-11-01",
      q: "x",
      page: "3",
      limit: "25",
    })
    expect(historyListInput(query)).toEqual({
      offset: 50,
      limit: 25,
      endpointId: ["a"],
      status: ["failed"],
      actor: "user:admin",
      from: "2026-11-01",
      q: "x",
    })
    expect(historyFilterCount(query)).toBe(5)
  })

  it("pins the endpoint of the endpoint tab", () => {
    const query = parseHistoryQuery({ endpointId: "other" })
    expect(historyListInput(query, "mine")).toEqual({
      offset: 0,
      limit: 25,
      endpointId: ["mine"],
    })
  })
})

describe("formatting", () => {
  it("titles execution errors", () => {
    expect(
      executionErrorTitle({ kind: "http", message: "no", status: 401 })
    ).toBe("Provider error (HTTP 401)")
    expect(executionErrorTitle({ kind: "invalid_output", message: "x" })).toBe(
      "Invalid output"
    )
  })

  it("formats token counts", () => {
    expect(formatTokens(12345)).toBe("12,345")
    expect(formatTokens(null)).toBe("—")
  })
})
