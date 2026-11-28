/**
 * Example value for a JSON Schema (ai-endpoints/08): the playground pre-fills
 * its input editor with it. Client-safe, no dependencies.
 *
 * Per (sub)schema, the first of: `const`, `default`, the first of `examples`
 * (or `example`), the first of `enum`; otherwise a placeholder of its type:
 * objects list every property (required and optional, in declaration order),
 * arrays hold one example item (or `minItems` of them; none when
 * `maxItems: 0`), strings are empty (or a format-shaped example; padded to
 * `minLength`), numbers use `minimum` / `exclusiveMinimum` (else 0), booleans
 * are false. `anyOf` / `oneOf` take their first branch, `allOf` branches are
 * merged, local `$ref`s (`#/$defs/…`, `#/definitions/…`) are followed. Depth is
 * capped so recursive schemas terminate.
 */

type Schema = Record<string, unknown>

const MAX_DEPTH = 8

const FORMAT_EXAMPLES: Record<string, string> = {
  email: "user@example.com",
  "idn-email": "user@example.com",
  uri: "https://example.com",
  "uri-reference": "https://example.com",
  iri: "https://example.com",
  url: "https://example.com",
  hostname: "example.com",
  "idn-hostname": "example.com",
  "date-time": "2026-01-01T00:00:00Z",
  date: "2026-01-01",
  time: "00:00:00Z",
  duration: "P1D",
  uuid: "00000000-0000-4000-8000-000000000000",
  ipv4: "127.0.0.1",
  ipv6: "::1",
}

const isSchema = (v: unknown): v is Schema =>
  typeof v === "object" && v !== null && !Array.isArray(v)

const has = (s: Schema, key: string) =>
  Object.prototype.hasOwnProperty.call(s, key)

/** `#/$defs/a/b` → the subschema of `root`, or undefined. */
function resolveRef(root: Schema, ref: string): Schema | undefined {
  if (!ref.startsWith("#")) return undefined
  const parts = ref
    .slice(1)
    .split("/")
    .filter(Boolean)
    .map((p) => decodeURIComponent(p.replace(/~1/g, "/").replace(/~0/g, "~")))
  let node: unknown = root
  for (const part of parts) {
    if (!isSchema(node)) return undefined
    node = node[part]
  }
  return isSchema(node) ? node : undefined
}

/** Shallow merge of `allOf` branches (properties / required combined). */
function mergeAllOf(schema: Schema, root: Schema, depth: number): Schema {
  const branches = (schema.allOf as unknown[]).filter(isSchema)
  const merged: Schema = { ...schema }
  delete merged.allOf
  const properties: Schema = isSchema(schema.properties)
    ? { ...schema.properties }
    : {}
  const required = new Set(
    Array.isArray(schema.required) ? schema.required.map(String) : []
  )
  for (const raw of branches) {
    const branch = normalize(raw, root, depth)
    if (isSchema(branch.properties))
      Object.assign(properties, branch.properties)
    if (Array.isArray(branch.required)) {
      branch.required.forEach((r) => required.add(String(r)))
    }
    for (const [key, value] of Object.entries(branch)) {
      if (key !== "properties" && key !== "required" && !has(merged, key)) {
        merged[key] = value
      }
    }
  }
  if (Object.keys(properties).length > 0) merged.properties = properties
  if (required.size > 0) merged.required = [...required]
  return merged
}

/** Follows `$ref`, merges `allOf`. */
function normalize(schema: Schema, root: Schema, depth: number): Schema {
  let current = schema
  if (typeof current.$ref === "string") {
    const target = resolveRef(root, current.$ref)
    if (target) {
      const rest = { ...current }
      delete rest.$ref
      current = { ...target, ...rest }
    }
  }
  if (Array.isArray(current.allOf) && depth < MAX_DEPTH) {
    current = mergeAllOf(current, root, depth + 1)
  }
  return current
}

function typeOf(schema: Schema): string | undefined {
  const t = schema.type
  if (typeof t === "string") return t
  if (Array.isArray(t)) {
    const types = t.map(String)
    return types.find((x) => x !== "null") ?? types[0]
  }
  if (isSchema(schema.properties) || has(schema, "additionalProperties"))
    return "object"
  if (has(schema, "items") || has(schema, "prefixItems")) return "array"
  return undefined
}

function numberExample(schema: Schema, integer: boolean): number {
  const min = typeof schema.minimum === "number" ? schema.minimum : undefined
  const exMin =
    typeof schema.exclusiveMinimum === "number"
      ? schema.exclusiveMinimum
      : undefined
  const max = typeof schema.maximum === "number" ? schema.maximum : undefined
  let value =
    min ?? (exMin !== undefined ? exMin + (integer ? 1 : 0.1) : undefined) ?? 0
  if (max !== undefined && value > max) value = max
  if (integer) value = Math.ceil(value)
  if (typeof schema.multipleOf === "number" && schema.multipleOf > 0) {
    value = Math.ceil(value / schema.multipleOf) * schema.multipleOf
  }
  return value
}

function stringExample(schema: Schema): string {
  const format = typeof schema.format === "string" ? schema.format : ""
  let value = FORMAT_EXAMPLES[format] ?? ""
  const min = typeof schema.minLength === "number" ? schema.minLength : 0
  if (value.length < min) value = value + "x".repeat(min - value.length)
  return value
}

function example(raw: unknown, root: Schema, depth: number): unknown {
  if (raw === true || !isSchema(raw)) return null
  const schema = normalize(raw, root, depth)
  if (has(schema, "const")) return schema.const
  if (has(schema, "default")) return schema.default
  if (Array.isArray(schema.examples) && schema.examples.length > 0)
    return schema.examples[0]
  if (has(schema, "example")) return schema.example
  if (Array.isArray(schema.enum) && schema.enum.length > 0)
    return schema.enum[0]
  if (depth >= MAX_DEPTH) return null

  for (const key of ["anyOf", "oneOf"] as const) {
    const branches = schema[key]
    if (Array.isArray(branches) && branches.length > 0) {
      const first =
        branches.find((b) => isSchema(b) && b.type !== "null") ?? branches[0]
      const rest = { ...schema }
      delete rest[key]
      return example(
        isSchema(first) ? { ...rest, ...first } : rest,
        root,
        depth + 1
      )
    }
  }

  switch (typeOf(schema)) {
    case "object": {
      const out: Record<string, unknown> = {}
      if (isSchema(schema.properties)) {
        for (const [key, sub] of Object.entries(schema.properties)) {
          out[key] = example(sub, root, depth + 1)
        }
      }
      return out
    }
    case "array": {
      if (schema.maxItems === 0) return []
      if (Array.isArray(schema.prefixItems)) {
        return schema.prefixItems.map((s) => example(s, root, depth + 1))
      }
      const items = Array.isArray(schema.items) ? schema.items[0] : schema.items
      if (!isSchema(items)) return []
      const count = Math.max(
        1,
        typeof schema.minItems === "number" ? schema.minItems : 0
      )
      return Array.from({ length: count }, () =>
        example(items, root, depth + 1)
      )
    }
    case "string":
      return stringExample(schema)
    case "integer":
      return numberExample(schema, true)
    case "number":
      return numberExample(schema, false)
    case "boolean":
      return false
    case "null":
      return null
    default:
      return null
  }
}

/** Example value for `schema`; no schema → `{}`. */
export function schemaSkeleton(
  schema: Record<string, unknown> | null | undefined
): unknown {
  if (!schema) return {}
  const value = example(schema, schema, 0)
  return value === null && typeOf(schema) === undefined ? {} : value
}
