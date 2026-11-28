# 05: Search execution history via REST

Part of **ai-endpoints**.

**What to build:** Users and keys with `read` can browse and search the execution history over REST: across all accessible endpoints or for one endpoint, and fetch a single execution with every recorded detail.

**Blocked by:** 04

**Status:** ready-for-agent

- [ ] Paginated list, newest first, filterable by endpoint, status, caller, model and date range
- [ ] Text search over input and result
- [ ] Get a single execution, including the prompt snapshot and raw provider response
- [ ] Executions of out-of-scope endpoints are invisible (list) or 404 (get)
- [ ] Executions are removed when their endpoint is deleted
