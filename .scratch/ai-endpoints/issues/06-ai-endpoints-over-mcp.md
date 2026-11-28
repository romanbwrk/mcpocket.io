# 06: AI endpoints over MCP

Part of **ai-endpoints**.

**What to build:** An authorised agent connected over MCP can find and call AI endpoints: list the endpoints in scope, see one's description and input schema, and execute it with JSON input, getting the result back. MCP calls show up in execution history with the agent as the caller.

**Blocked by:** 04

**Status:** done

- [x] Tools to list endpoints (optionally by folder), describe one (including input/output schema), and execute one by id or slug
- [x] Same validation, permission, scope and rate-limit rules as REST; errors come back as MCP tool errors
- [x] An MCP key scoped to a folder sees and can call every endpoint in that folder's subtree, alongside its tubes; endpoints outside it are not listed and calling them fails as not found
- [x] Executions record the MCP caller as actor
- [x] Follow the existing MCP tool shape and connection-scope conventions; MCP server tests cover list, describe, execute and the out-of-scope case

**Notes (implementation):**
- Tools in `packages/core/src/mcp/tools/endpoints.ts` (`endpointTools`, registered in `mcpTools` and as the "AI endpoints" group of the dashboard MCP page in `lib/dashboard/mcp.ts`):
  - `list_endpoints` (`read`): input `ListAiEndpointsInputSchema` (`folderId?` incl. `null` = top level, `connectionId?`, `offset`, `limit`) → `{ data: [{ id, folderId, name, slug, description?, model, hasInputSchema, hasOutputSchema }], page }` (`summarizeEndpoint`).
  - `get_endpoint` (`read`): `{ id }` (id or slug) → `{ data: AiEndpoint }` (same as REST GET, incl. systemPrompt, params, inputSchema, outputSchema).
  - `execute_endpoint` (`endpoints:execute`): `{ id, input? }` → `{ data: AiExecutionOutcome }` via `services.aiExecutions.execute(ref, { input }, { signal })`; the actor is the MCP session's (e.g. `agent:<X-Agent-Id>`). Errors are normal tool errors (`normalizeError`) with `details.executionId`.
- `McpToolDefinition.run` gained an optional third argument `McpToolContext { signal }`; the server passes the MCP request's `extra.signal` (client cancellation aborts the provider call → recorded as a failed `network` execution). Scoped-connection wrappers forward it.
- Scope: folder-bound connections see/call the subtree's endpoints (narrowed folder scope); out-of-scope refs are `not_found`. Tube-bound connections hide the three tools (`TUBE_SCOPED_HIDDEN_TOOLS`), since a tube scope covers no endpoints. Rate limiting is unchanged: every MCP HTTP request already counts against the key.
- `provider_error` / `provider_timeout` added to `MCP_INSTRUCTIONS` (plus a short AI-endpoints paragraph) and to `MCP_ERROR_CODES`; folder-scoped instructions mention endpoints.
- Tests: `packages/core/src/mcp/endpoints.test.ts` (list incl. folder filters, describe by id/slug, execute with structured output + recorded actor, validation/provider errors as tool errors, readonly role, folder-bound connection incl. out-of-scope not_found, folder-scoped key, tube-bound hides tools). README: "AI endpoints over MCP".
