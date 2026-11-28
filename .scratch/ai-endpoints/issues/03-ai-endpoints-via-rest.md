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

**Status:** ready-for-agent

- [ ] CRUD + move endpoints via REST, paginated list filterable by folder; slug lookup works alongside id
- [ ] Input/output schemas are validated as JSON Schema when saved; an unknown connection is rejected
- [ ] Endpoints appear as leaves in the folder tree response and are deleted with their folder on recursive delete; a folder containing endpoints is "not empty"
- [ ] A key scoped to a folder can access every tube **and every endpoint** in that folder and its subfolders (same inheritance as tubes today)
- [ ] API key access scopes also gain `endpointIds`, behaving like `tubeIds` (grant a single endpoint without its folder); out-of-scope endpoints are 404
- [ ] Changes are emitted as events and recorded in audit history like tube changes
- [ ] Works on json, sqlite and mongo storage; service and route tests cover scope and permissions
