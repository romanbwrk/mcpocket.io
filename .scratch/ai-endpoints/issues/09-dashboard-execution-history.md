# 09: Dashboard: searchable execution history + execution inspector

Part of **ai-endpoints**.

**What to build:** A history page under AI lists executions across all endpoints, plus a per-endpoint history tab. Users can filter and search, and open an execution to inspect everything recorded about it.

**Blocked by:** 05, 07

**Status:** ready-for-agent

- [ ] Table with time (UTC), endpoint, caller, model, status, tokens, cost and duration; paginated with page size selection
- [ ] Filters for endpoint, status, caller, model and date range, plus text search; filters live in the URL
- [ ] Inspector shows input, system-prompt snapshot, generation params, result, raw provider response and error
- [ ] Per-endpoint tab reuses the same list, pre-filtered
- [ ] Empty and loading states follow existing dashboard patterns
