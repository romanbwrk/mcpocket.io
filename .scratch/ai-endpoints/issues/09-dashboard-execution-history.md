# 09: Dashboard: searchable execution history + execution inspector

Part of **ai-endpoints**.

**What to build:** A history page under AI lists executions across all endpoints, plus a per-endpoint history tab. Users can filter and search, and open an execution to inspect everything recorded about it.

**Blocked by:** 05, 07

**Status:** done

- [x] Table with time (UTC), endpoint, caller, model, status, tokens, cost and duration; paginated with page size selection
- [x] Filters for endpoint, status, caller, model and date range, plus text search; filters live in the URL
- [x] Inspector shows input, system-prompt snapshot, generation params, result, raw provider response and error
- [x] Per-endpoint tab reuses the same list, pre-filtered
- [x] Empty and loading states follow existing dashboard patterns

**Notes (implementation):**
- Routes: global `/dashboard/ai/history` (`app/dashboard/ai/history/page.tsx` + `loading.tsx`; `/dashboard/ai` redirects there) and the endpoint tab `/dashboard/endpoints/[id]/history` (`app/dashboard/endpoints/[id]/history/page.tsx`; slug → id redirect keeps the query; new "History" tab in `endpoint-header.tsx`, covered by `[id]/loading.tsx`). Removed the empty leftover dirs `app/dashboard/ai/[id]` and `app/api/ai/providers/[provider]`.
- URL state: `lib/dashboard/ai-history.ts` (tested) — REST filter names `endpointId`, `status`, `actor`, `model`, `from`, `to`, `q`, plus `page`, `limit` (25/50/100, as the tube view) and `execution` (inspector). Lenient parsing, canonical hrefs (filter / size changes reset the page, inspector param kept apart from Suspense keys), `historyListInput(query, endpointId?)` → `aiExecutions.list` (the endpoint tab pins its endpoint and ignores the URL's). The playground's `executionHref` (`/dashboard/endpoints/<id>/history?execution=<id>`) is unchanged and opens the inspector.
- Shared server component `components/dashboard/execution-history.tsx` (`ExecutionHistory`): filters + Suspense-keyed table (time UTC with seconds, endpoint (global only), caller, model, status + error kind, tokens, cost (`*` = estimated), duration; rows open the inspector like the tube view's `ItemRow`) + `ListPagination`; empty states (no executions / no matches / page out of range) and service errors (e.g. unknown `endpointId`) follow the tube view. Caller/model are exact-match inputs with `<datalist>` suggestions from the endpoints' models, the current user and the newest 200 executions (no storage helper added).
- Filters: `components/dashboard/execution-filters.tsx` (search, status chips applied immediately, endpoint select on the global page, caller, model, From/To UTC dates; `to` date = whole day).
- Inspector: `components/dashboard/execution-inspector.tsx` (right sheet, `services.aiExecutions.get`): details (endpoint link, caller, connection + adapter, model / answering model, finish reason, tokens, cost + source, duration, start/completion), error (kind title, HTTP status, message, schema issues), input, system-prompt snapshot, generation params, result (text or JSON), raw provider response; "Execution not found" for unknown / out-of-scope ids.
- Reuse: pagination footer extracted to `components/dashboard/list-pagination.tsx` (tube item table uses it too; `PageSizeSelect` now takes precomputed option hrefs); `ExecutionStatusBadge` (`execution-status.tsx`) shared with the playground.
- Sidebar: "AI" opens the history and has sub-items History and Connections (Connections only with `manageAccess`).
- Verified: unit tests (`ai-history.test.ts`), `npm test`, typecheck, lint, build; browser check on throwaway JSON storage with a mock provider (global list, status/search/endpoint/date/caller filters, pagination + page size, row click → inspector, Escape closes, per-endpoint tab, playground "View execution in history" → tab with inspector open, unknown execution, slug redirect; no console errors).

