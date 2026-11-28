# 04: Execute an endpoint via REST and record every call

Part of **ai-endpoints**.

**What to build:** A caller POSTs JSON input to an endpoint and gets the AI-generated result back. The input is validated against the endpoint's input schema; the system prompt plus input are sent to the endpoint's connection via the provider adapter. When an output schema exists, structured output is requested (`response_format` json_schema) and the result is parsed and validated against it.

Every call, successful or failed, is stored as an **execution**: endpoint, caller (actor), input, system-prompt snapshot, provider/connection, model, generation params, raw provider response, generated result, token usage, estimated cost, duration, status and error.

Cost: use the provider-reported cost when present (e.g. OpenRouter `usage.cost`); otherwise compute from the endpoint's per-1M-token pricing; otherwise leave empty.

**Blocked by:** 03

**Status:** ready-for-agent

- [ ] New capability for executing endpoints, granted to admin, operator and agent roles (not readonly); scope applies
- [ ] Invalid input → 400 with schema issues, still recorded as a failed execution (no provider call made)
- [ ] Provider errors, timeouts and output that fails the output schema are returned as clear errors and recorded with status `failed`
- [ ] Response includes the result plus execution id, usage, cost and duration
- [ ] The API key's existing rate limiting applies to execution
- [ ] Executions are persisted on json, sqlite and mongo storage
- [ ] Tests use a mocked provider; cover success, structured output, invalid input, provider error, and both cost paths
