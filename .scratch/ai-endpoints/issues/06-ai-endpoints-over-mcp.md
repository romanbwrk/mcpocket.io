# 06: AI endpoints over MCP

Part of **ai-endpoints**.

**What to build:** An authorised agent connected over MCP can find and call AI endpoints: list the endpoints in scope, see one's description and input schema, and execute it with JSON input, getting the result back. MCP calls show up in execution history with the agent as the caller.

**Blocked by:** 04

**Status:** ready-for-agent

- [ ] Tools to list endpoints (optionally by folder), describe one (including input/output schema), and execute one by id or slug
- [ ] Same validation, permission, scope and rate-limit rules as REST; errors come back as MCP tool errors
- [ ] An MCP key scoped to a folder sees and can call every endpoint in that folder's subtree, alongside its tubes; endpoints outside it are not listed and calling them fails as not found
- [ ] Executions record the MCP caller as actor
- [ ] Follow the existing MCP tool shape and connection-scope conventions; MCP server tests cover list, describe, execute and the out-of-scope case
