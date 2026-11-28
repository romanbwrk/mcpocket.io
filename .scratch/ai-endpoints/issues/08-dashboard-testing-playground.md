# 08: Dashboard: testing playground

Part of **ai-endpoints**.

**What to build:** On an endpoint's page, a playground lets the user enter JSON input (pre-filled with a skeleton from the input schema), run the endpoint, and see the result along with tokens, cost, duration and any error. Each run is a normal execution recorded in history, with a link to it.

**Blocked by:** 04, 07

**Status:** done

- [x] JSON input editor pre-filled from the input schema; schema issues shown before and after running
- [x] Run shows progress, then the result (formatted JSON or text), usage, cost and duration
- [x] Provider and validation errors are displayed clearly
- [x] Unsaved configuration changes are flagged: the playground runs the saved configuration
- [x] Link from the run to its execution in history

**Notes (implementation):**
- Route: `/dashboard/endpoints/[id]/playground` (`app/dashboard/endpoints/[id]/playground/page.tsx`; slug → redirect to the id URL; the `[id]/loading.tsx` skeleton covers it). New "Playground" tab in `endpoint-header.tsx` (`EndpointTab = "configuration" | "playground"`).
- UI: `components/dashboard/endpoint-playground.tsx` (client). Input card = `JsonEditor` pre-filled with `schemaSkeleton(inputSchema)`, live validation via `validateJsonText` (any JSON value; parse errors with line/col, Ajv schema issues shown as `input/<pointer>`); Run is disabled while invalid; Ctrl/⌘+Enter runs; "Reset to skeleton" / "Format". Result card: elapsed-time spinner while running, then a Succeeded/Failed badge, metrics (duration, tokens in/out/total, cost + provider/estimated, answering model, finish reason), result as highlighted JSON (`JsonView`) or wrapped text, and the error box (title per code/kind, message, issues incl. `result/...` for invalid output). Readonly users (no `endpoints:execute`) see a notice and a disabled Run (`DashboardPermissions.executeEndpoints`, new).
- Server action `runEndpointAction(id, input)` (`app/dashboard/actions.ts`) → `services.aiExecutions.execute(id, { input })` with the dashboard user's services (actor `user:<name>`). Returns `PlaygroundRun` (`lib/dashboard/ai-playground.ts`): `{ status: "succeeded", outcome }` or, for any error carrying `details.executionId` (recorded), `{ status: "failed", executionId, error, execution }` where `execution` = the recorded execution summary (`aiExecutions.get` → usage/cost/duration of the failed run, null if unreadable). Errors before anything is recorded (unknown endpoint, forbidden, malformed body) are ordinary `ActionResult` errors. No revalidation (nothing in the tree changes).
- Unsaved changes: `components/dashboard/endpoint-draft-store.ts` — in-memory client store keyed by endpoint id. The editor writes its draft (fields + the saved fields it started from) from an effect and restores it on mount, so the draft survives switching tabs; the playground subscribes (`useEndpointDraft`, server snapshot null) and shows an amber notice listing the changed fields ("The playground runs the saved configuration", link back). The store also keeps the playground's input text and last run per endpoint. Full reload clears it (matches the server render).
- Helpers: `lib/dashboard/json-skeleton.ts` (`schemaSkeleton`: const > default > examples[0]/example > enum[0] > type placeholder; all properties; arrays one item / minItems; numeric bounds, minLength, formats; anyOf/oneOf first non-null branch, allOf merge, local `$ref`, depth cap), `validateJsonText` in `lib/dashboard/json-text.ts`, `lib/dashboard/ai-playground.ts` (`playgroundHref`, `executionHref`, `errorExecutionId`, `playgroundErrorView`, `formatCost`, `formatDuration`, `changedEndpointFields`, `describeChangedFields`). Tests: `json-skeleton.test.ts`, `ai-playground.test.ts`, `json-text.test.ts`, `permissions.test.ts`, and a playground case in `app/dashboard/actions.test.ts` (mock provider: success, invalid input w/o provider call, invalid output, HTTP 401, history count/actor, unknown endpoint).
- **Ticket 09 — execution link:** the playground links each run to `executionHref(endpointId, executionId)` = **`/dashboard/endpoints/<endpointId>/history?execution=<executionId>`** (per-endpoint history tab with the inspector opened by `?execution=`, like the tube view's `?item=`). 09 must add the `history` tab + page and open the inspector from that query param; until then the link 404s. Change `executionHref` in `lib/dashboard/ai-playground.ts` if 09 picks a different URL.
- Verified in a browser (headless Chrome, dev server on throwaway JSON storage, local mock provider): skeleton, live schema issues, progress, structured + text results, invalid-output and HTTP 401 errors, unsaved-changes notice appearing/disappearing after save, state kept across tab switches, slug redirect, no console errors.

