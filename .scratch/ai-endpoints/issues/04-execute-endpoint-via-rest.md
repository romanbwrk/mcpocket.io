# 04: Execute an endpoint via REST and record every call

Part of **ai-endpoints**.

**What to build:** A caller POSTs JSON input to an endpoint and gets the AI-generated result back. The input is validated against the endpoint's input schema; the system prompt plus input are sent to the endpoint's connection via the provider adapter. When an output schema exists, structured output is requested (`response_format` json_schema) and the result is parsed and validated against it.

Every call, successful or failed, is stored as an **execution**: endpoint, caller (actor), input, system-prompt snapshot, provider/connection, model, generation params, raw provider response, generated result, token usage, estimated cost, duration, status and error.

Cost: use the provider-reported cost when present (e.g. OpenRouter `usage.cost`); otherwise compute from the endpoint's per-1M-token pricing; otherwise leave empty.

**Blocked by:** 03

**Status:** done

- [x] New capability for executing endpoints, granted to admin, operator and agent roles (not readonly); scope applies
- [x] Invalid input → 400 with schema issues, still recorded as a failed execution (no provider call made)
- [x] Provider errors, timeouts and output that fails the output schema are returned as clear errors and recorded with status `failed`
- [x] Response includes the result plus execution id, usage, cost and duration
- [x] The API key's existing rate limiting applies to execution
- [x] Executions are persisted on json, sqlite and mongo storage
- [x] Tests use a mocked provider; cover success, structured output, invalid input, provider error, and both cost paths

**Notes (implementation):**
- Capability `endpoints:execute` (`domain/access.ts`) for admin, operator, agent (not readonly). Scope: the endpoint is looked up through `services.aiEndpoints.get(ref)` (id or slug), so out-of-scope / tube-bound-MCP → 404.
- Entity `AiExecution` (`domain/schemas.ts`, `Dataset.aiExecutions`): `endpointId`, `endpointSlug` (snapshot), `actor` (`actorToString`), `status` (`succeeded` | `failed`), `input`, `systemPrompt` snapshot, `connectionId`, `connectionName`/`adapter` (null if the connection could not be resolved), `model` (requested), `responseModel`, `params?`, `structured` (output schema used), `rawResponse?` (provider body, or error body), `result?` (absent on failure), `finishReason`, `usage {promptTokens, completionTokens, totalTokens} | null`, `cost`, `costSource` (`provider` | `pricing` | null), `durationMs`, `error {kind, message, status?, issues?} | null` (kinds: `invalid_input`, `connection`, `http`, `network`, `timeout`, `invalid_response`, `invalid_output`), `createdAt` (start), `completedAt`.
- Storage: `storage.aiExecutions` = CRUD + `list`/`count(AiExecutionQuery)` (newest first) + `deleteByEndpoint(id)`. Query already supports everything ticket 05 needs: `endpointId` (one or array — pass the in-scope endpoint ids for scoped keys), `status` (one or array), `actor`, `model`, `from` (>=) / `to` (<) ISO, `text` (case-insensitive substring of `executionSearchText` = string/number leaves of input + result + error message, lower-cased, capped at 20k chars; `domain/ai-executions.ts`). json `ai-executions.json`; sqlite table `ai_executions` (columns endpoint_id/status/actor/model/search_text, `SCHEMA_VERSION` 4); mongo `ai_executions` (+ derived `_searchText`, regex-escaped substring match). Contract tests cover filters/search. Executions are reset on re-seed (not an access collection); seed checks `endpointId`.
- **Already done for 05:** `deleteEndpointCascade` deletes the endpoint's executions (single delete and recursive folder delete). 05 still needs the read service + REST.
- Service `services.aiExecutions.execute(ref, body, { timeoutMs?, signal? })` (`services/ai-executions.ts`): body `{ input?: any JSON }` (strict; default `{}`; ZodError → plain 400, not recorded). Order: parse → capability → endpoint (scope) → input schema → `resolveAiConnection` → `adapter.chatCompletion` (outside any transaction; system message only when the prompt is non-empty; user message = string input as-is, else `JSON.stringify(input)`; `responseFormat` json_schema with `name = slug[0..64]`, `strict: false`; OpenRouter base URLs get `extraBody: { usage: { include: true } }`) → output parse/validate → one write of the execution (skipped if the endpoint was deleted meanwhile). Returns `AiExecutionOutcome { executionId, endpointId, status, result, model, finishReason, usage, cost, costSource, durationMs }`. Helpers `executionCost(usage, pricing)`, `providerExtraBody(connection)`, `MAX_EXECUTION_BODY_BYTES` (1 MB).
- Errors (all carry `details.executionId`): input schema → `ValidationError` 400 `details: { executionId, issues }` (paths `input/...`); connection unusable → the original AppError (e.g. 409 decrypt) with executionId merged into details; `ProviderCallError` (new in `domain/errors.ts`) with new codes `provider_error` → 502 (`details: { executionId, kind: http|network|invalid_response|invalid_output, status?, issues? }`) and `provider_timeout` → 504. A cancelled call (signal) is recorded as `network` "The call was cancelled".
- REST: `POST /api/ai/endpoints/{id|slug}/execute` (`app/api/ai/endpoints/[id]/execute/route.ts`) via `apiHandler` → the key's rate limit applies; passes `request.signal`. Tests: `services/ai-executions.test.ts` (json/sqlite/mongo, mock provider), `app/api/ai/endpoints/execute.test.ts` (routes incl. 429).
- **Ticket 06 (MCP):** call `services.aiExecutions.execute(ref, { input })` from the tool with the session's services (actor = MCP caller); tool capability `endpoints:execute`. Errors map through `normalizeError` as usual; add `provider_error` / `provider_timeout` to the MCP server instructions' code list and `MCP_ERROR_CODES` in `lib/dashboard/mcp.ts` (not done here).
- **Ticket 08 (playground):** call the same service from a server action with the dashboard user's services; on failure read `details.executionId` from the error to link to the recorded execution.

