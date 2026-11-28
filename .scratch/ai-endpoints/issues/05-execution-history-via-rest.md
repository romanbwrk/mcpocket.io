# 05: Search execution history via REST

Part of **ai-endpoints**.

**What to build:** Users and keys with `read` can browse and search the execution history over REST: across all accessible endpoints or for one endpoint, and fetch a single execution with every recorded detail.

**Blocked by:** 04

**Status:** done

- [x] Paginated list, newest first, filterable by endpoint, status, caller, model and date range
- [x] Text search over input and result
- [x] Get a single execution, including the prompt snapshot and raw provider response
- [x] Executions of out-of-scope endpoints are invisible (list) or 404 (get)
- [x] Executions are removed when their endpoint is deleted

**Notes (implementation):**
- Service `services.aiExecutions` (`services/ai-executions.ts`) gained `list(input)` and `get(id)`, both needing `read`.
  - `list` input (`ListAiExecutionsInputSchema`, query-string friendly, blank values ignored): `offset`/`limit` (defaults 0/100, max 1000), `endpointId` (id or slug; one, array or comma list — each resolved through `aiEndpoints.get`, so unknown / out-of-scope → 404), `status` (`succeeded`/`failed`, comma list), `actor` (exact `actorToString`, e.g. `api_key:ci`, `user:admin`), `model` (requested model, exact), `from` (>=) / `to` (<) ISO datetime with offset or a date (`from` date = start of UTC day; `to` date = whole day included), `q` (case-insensitive substring over input / result / error message). Invalid values → ZodError (400).
  - Returns `PageResult<AiExecutionSummary>` = `{ data, page: { offset, limit, total } }`, newest first. `AiExecutionSummary` = `AiExecution` without `systemPrompt` and `rawResponse` (`summarizeExecution` exported).
  - Scope: restricted (scoped, non-admin) callers without an `endpointId` filter get the in-scope endpoint ids (`canAccessLeaf("endpoint")`) passed as the storage `endpointId` array; none → empty page.
  - `get(id)` → full `AiExecution`; 404 `not_found` (entity "Execution") if unknown, not a UUID, or (scoped callers) its endpoint is missing / out of scope.
- REST: `GET /api/ai/executions` (`app/api/ai/executions/route.ts`), `GET /api/ai/executions/{id}` (`app/api/ai/executions/[id]/route.ts`), `GET /api/ai/endpoints/{id|slug}/executions` (`app/api/ai/endpoints/[id]/executions/route.ts`; same params, `endpointId` forced to the path ref). All via `apiHandler` + `queryObject`.
- Deletion with the endpoint was already implemented in 04 (`deleteEndpointCascade`, also on recursive folder delete); covered by the service and REST tests.
- Tests: `services/ai-executions.test.ts` (filters, search, pagination, get, scope; json/sqlite/mongo), `app/api/ai/executions/routes.test.ts` (REST incl. scoped key, 400/401/404, delete).
- **Ticket 09 (dashboard history):** call `services.aiExecutions.list({...filters})` / `.get(id)` from the dashboard with the user's services; the list carries input/result/error/usage/cost/duration for a table, `get` adds `systemPrompt` and `rawResponse` for the detail view. Distinct callers/models for filter dropdowns are not provided by the service (derive from the current page or add a helper if needed).
