import { describe, expect, it } from "vitest"

import { validateJsonSchema } from "@mcpocket/core/domain/json-schema"

import { schemaSkeleton } from "./json-skeleton"

describe("schemaSkeleton", () => {
  it("no schema / empty schema → {}", () => {
    expect(schemaSkeleton(null)).toEqual({})
    expect(schemaSkeleton(undefined)).toEqual({})
    expect(schemaSkeleton({})).toEqual({})
  })

  it("objects list required and optional properties in order", () => {
    const schema = {
      type: "object",
      required: ["text"],
      properties: {
        text: { type: "string" },
        count: { type: "integer" },
        ratio: { type: "number" },
        urgent: { type: "boolean" },
        nothing: { type: "null" },
      },
    }
    const value = schemaSkeleton(schema)
    expect(value).toEqual({
      text: "",
      count: 0,
      ratio: 0,
      urgent: false,
      nothing: null,
    })
    expect(Object.keys(value as object)).toEqual([
      "text",
      "count",
      "ratio",
      "urgent",
      "nothing",
    ])
  })

  it("prefers const, default, examples, example, then enum", () => {
    expect(
      schemaSkeleton({
        type: "object",
        properties: {
          c: { const: "fixed", default: "no" },
          d: { type: "string", default: "dflt", examples: ["no"] },
          e: { type: "string", examples: ["first", "second"], enum: ["x"] },
          f: { type: "number", example: 4.5 },
          g: { type: "string", enum: ["low", "high"] },
        },
      })
    ).toEqual({ c: "fixed", d: "dflt", e: "first", f: 4.5, g: "low" })
  })

  it("an object-level default wins over its properties", () => {
    expect(
      schemaSkeleton({
        type: "object",
        default: { a: 1 },
        properties: { a: { type: "string" } },
      })
    ).toEqual({ a: 1 })
  })

  it("arrays hold one item (or minItems), none when maxItems is 0", () => {
    expect(
      schemaSkeleton({ type: "array", items: { type: "string" } })
    ).toEqual([""])
    expect(
      schemaSkeleton({
        type: "array",
        minItems: 2,
        items: { type: "object", properties: { id: { type: "integer" } } },
      })
    ).toEqual([{ id: 0 }, { id: 0 }])
    expect(
      schemaSkeleton({ type: "array", maxItems: 0, items: { type: "string" } })
    ).toEqual([])
    expect(schemaSkeleton({ type: "array" })).toEqual([])
    expect(
      schemaSkeleton({
        type: "array",
        prefixItems: [{ type: "string" }, { type: "integer" }],
      })
    ).toEqual(["", 0])
  })

  it("respects numeric bounds, string lengths and formats", () => {
    expect(
      schemaSkeleton({
        type: "object",
        properties: {
          min: { type: "integer", minimum: 3 },
          exclusive: { type: "integer", exclusiveMinimum: 0 },
          float: { type: "number", minimum: 0.5 },
          capped: { type: "number", maximum: -1 },
          multiple: { type: "integer", minimum: 1, multipleOf: 5 },
          short: { type: "string", minLength: 3 },
          email: { type: "string", format: "email" },
          when: { type: "string", format: "date-time" },
        },
      })
    ).toEqual({
      min: 3,
      exclusive: 1,
      float: 0.5,
      capped: -1,
      multiple: 5,
      short: "xxx",
      email: "user@example.com",
      when: "2026-01-01T00:00:00Z",
    })
  })

  it("nullable type arrays use the non-null type; untyped objects/arrays are inferred", () => {
    expect(
      schemaSkeleton({
        properties: {
          name: { type: ["null", "string"] },
          tags: { items: { type: "string" } },
          meta: { additionalProperties: true },
        },
      })
    ).toEqual({ name: "", tags: [""], meta: {} })
  })

  it("anyOf / oneOf take the first non-null branch, allOf merges", () => {
    expect(
      schemaSkeleton({
        type: "object",
        properties: {
          a: { anyOf: [{ type: "null" }, { type: "integer", minimum: 2 }] },
          b: { oneOf: [{ type: "string", enum: ["x"] }, { type: "number" }] },
          c: {
            allOf: [
              { type: "object", properties: { one: { type: "string" } } },
              { properties: { two: { type: "boolean" } }, required: ["two"] },
            ],
          },
        },
      })
    ).toEqual({ a: 2, b: "x", c: { one: "", two: false } })
  })

  it("follows local $refs and stops on recursion", () => {
    const schema = {
      type: "object",
      properties: {
        customer: { $ref: "#/$defs/customer" },
        tree: { $ref: "#/definitions/node" },
      },
      $defs: {
        customer: {
          type: "object",
          properties: { name: { type: "string" } },
        },
      },
      definitions: {
        node: {
          type: "object",
          properties: { child: { $ref: "#/definitions/node" } },
        },
      },
    }
    const value = schemaSkeleton(schema) as Record<string, unknown>
    expect(value.customer).toEqual({ name: "" })
    expect(JSON.stringify(value.tree).length).toBeLessThan(500)
    expect(schemaSkeleton({ $ref: "#/missing" })).toEqual({})
  })

  it("the skeleton of a typical input schema validates against it", () => {
    const schema = {
      type: "object",
      required: ["ticket", "priority", "labels"],
      properties: {
        ticket: {
          type: "object",
          required: ["title", "body"],
          properties: {
            title: { type: "string", minLength: 1 },
            body: { type: "string" },
            reporter: { type: "string", format: "email" },
          },
        },
        priority: { type: "string", enum: ["low", "normal", "high"] },
        labels: { type: "array", items: { type: "string" }, minItems: 1 },
        maxWords: { type: "integer", minimum: 10, maximum: 500 },
      },
      additionalProperties: false,
    }
    expect(validateJsonSchema(schema, schemaSkeleton(schema))).toEqual([])
  })
})
