# 03: Create and manage AI endpoints via REST

Part of **ai-endpoints**.

**What to build:** An **AI endpoint** is a configured LLM call living in a folder or at the root, just like a tube. Users and keys with `structure:manage` can create, update, move and delete endpoints via REST. Endpoints respect workspace isolation and access scope exactly like tubes.

Endpoint configuration:
- name, slug (unique per workspace), description
- system prompt
- provider connection (ticket 02) and model id
- generation parameters (temperature, max tokens, top_p, stop, …; optional)
- optional input JSON schema and output JSON schema
- optional pricing (input / output price per 1M tokens) used for cost estimation when the provider does not report cost

**Blocked by:** 01, 02

**Status:** done

- [x] CRUD + move endpoints via REST, paginated list filterable by folder; slug lookup works alongside id
- [x] Input/output schemas are validated as JSON Schema when saved; an unknown connection is rejected
- [x] Endpoints appear as leaves in the folder tree response and are deleted with their folder on recursive delete; a folder containing endpoints is "not empty"
- [x] A key scoped to a folder can access every tube **and every endpoint** in that folder and its subfolders (same inheritance as tubes today)
- [x] API key access scopes also gain `endpointIds`, behaving like `tubeIds` (grant a single endpoint without its folder); out-of-scope endpoints are 404
- [x] Changes are emitted as events and recorded in audit history like tube changes
- [x] Works on json, sqlite and mongo storage; service and route tests cover scope and permissions

**Notes (implementation):**
- Entity `AiEndpoint` (`packages/core/src/domain/schemas.ts`, `Dataset.aiEndpoints`): `id`, `folderId` (null = top level), `name`, `slug` (`AiEndpointSlugSchema`: lowercase `a-z0-9` + single hyphens, ≤100, never UUID-shaped so `isUuidRef(ref)` decides id vs slug), `description?`, `systemPrompt` (string, may be ""), `connectionId`, `model`, `params?` (`AiGenerationParams`: temperature, maxTokens, topP, stop: string[], frequencyPenalty, presencePenalty, seed — same names as the adapter's `GenerationParams`), `inputSchema?`, `outputSchema?`, `pricing?` (`{ inputPerMillion, outputPerMillion }`), timestamps. No `createdBy` / `enabled`.
- Leaf kind `endpoint` (`LEAF_KIND_META`: treeKey `endpoints`, scopeKey `endpointIds`, entity `Endpoint`); `AccessScopeSchema.endpointIds`; `LEAF_KIND_OPS.endpoint` in `services/leaves.ts`; explorer DTO `ExplorerEndpoint` (`slug`, `model`) in `lib/dashboard/explorer.ts` (`toExplorerEndpoints`). "Not empty" messages now only list leaf kinds with a non-zero count (details still carry every kind: `{ subfolders, tubes, endpoints }`).
- Storage: repo `storage.aiEndpoints` (CRUD + `list`/`count` with `{ folderId?, connectionId? }` + `findBySlug`) on json (`ai-endpoints.json`), sqlite (`ai_endpoints`, columns folder_id / connection_id / slug, `SCHEMA_VERSION` 3), mongo (`ai_endpoints`); contract test. Not an access collection: a re-seed resets endpoints (seed integrity checks folderId, slug uniqueness, and connectionId when the seed has connections).
- Service `services.aiEndpoints` (`services/ai-endpoints.ts`): `list({ folderId?, connectionId?, offset, limit })`, `get(ref)`, `create`, `update(ref, patch)` (moving = `folderId`; `null` clears description/params/schemas/pricing; no-op updates write nothing), `move(ref, folderId)`, `delete(ref)` — `ref` = id or slug. `read` to read, `structure:manage` to write; scope via `ScopeView.canAccessLeaf("endpoint", …)`, out of scope → 404 `Endpoint`, writes to unwritable folders → 403/404 like tubes. Schemas validated with `assertValidJsonSchema(schema, "inputSchema" | "outputSchema")` (new optional field-name arg). Unknown `connectionId` → 400 (`details: [{ path: "connectionId" }]`). Explicit slug taken → 409; omitted slug → `slugify(name)` made unique with `-2`, `-3`, ….
- Events `endpoint.created|updated|deleted` (`EndpointEvent`: `endpointId`, `folderId`; structural, so they refresh the explorer). Audit `ai_endpoint.*` (targetType `ai_endpoint`, full config snapshot) via `services/ai-endpoint-records.ts`, which also holds `deleteEndpointCascade` (used by `delete` and recursive folder delete) — **ticket 05: delete the endpoint's executions there.**
- `AI_CONNECTION_DEPENDENTS` counts endpoints per connection (delete refused with `{ dependents: { endpoint: N } }`). `services.aiConnections.options()` / `GET /api/ai/connections/options` → `{ id, name, adapter }[]` for `structure:manage` (connection picker, ticket 07).
- REST: `app/api/ai/endpoints` (GET list, POST) and `app/api/ai/endpoints/[id]` (GET/PATCH/DELETE, `[id]` = id or slug); ticket 04 can add `[id]/execute`. `GET /api/folders/tree`, MCP `get_folder_tree` and the folder-tree resource return `rootEndpoints` (nodes carry `endpoints`). Tests: `services/ai-endpoints.test.ts` (json/sqlite/mongo), `app/api/ai/endpoints/routes.test.ts`.
- Dashboard: the API key form carries `endpointIds` through unchanged on edit (no picker yet) and the scope summary counts endpoints; tube-bound MCP connections (`narrowActor`) see no endpoints, folder-bound ones see the folder's endpoints (ticket 06).
