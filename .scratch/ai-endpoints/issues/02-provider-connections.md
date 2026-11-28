# 02: Provider connections (REST + dashboard)

Part of **ai-endpoints**.

**What to build:** An admin can register **provider connections**: any OpenAI-compatible API (OpenRouter, OpenAI, Groq, Together, Ollama, vLLM, …). A connection is a name, a base URL and a bearer API key. Endpoints (ticket 03) reference a connection instead of a hard-coded provider, so one key serves many endpoints and is rotated in one place.

Calls go through a provider adapter interface; this ticket ships the single **OpenAI-compatible** adapter (`/chat/completions`, `/models`, `Authorization: Bearer <key>`). The interface leaves room for non-compatible adapters later.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] Create, list, get, update, delete connections via REST; requires `access:manage` (admin)
- [x] The API key is encrypted at rest with a server secret from the environment, never returned in plain text (masked, e.g. last 4 chars); updating without a new key keeps the old one
- [x] Missing encryption secret → connections cannot be created, with a clear error; documented in `.env.example` and README
- [x] "Test connection" calls the provider's `/models` and reports success or the provider's error
- [x] Base URL is validated (http/https); optional extra headers are allowed (e.g. OpenRouter's `HTTP-Referer`)
- [x] Deleting a connection that endpoints still use is refused with the count of dependent endpoints
- [x] Dashboard page under AI to manage connections, including test-connection feedback
- [x] Works on json, sqlite and mongo storage; adapter tests use a mocked HTTP server, never a real provider

**Notes (implementation):**
- Entity `AiConnection` (`packages/core/src/domain/schemas.ts`, `Dataset.aiConnections`): `name` (unique, case-insensitive), `adapter` (`"openai-compatible"`), `baseUrl` (http/https, trailing `/` trimmed), `apiKeyEncrypted` (`v1.<iv>.<tag>.<ct>`, null = no auth), `apiKeyLast4`, `headers`. Repo `storage.aiConnections` (CRUD + `list`/`count`) on json (`ai-connections.json`), sqlite (`ai_connections`, `SCHEMA_VERSION` bumped to 2 — bump again when adding tables), mongo (`ai_connections`); contract test in `storage/testing/contract.ts`. Survives re-seed like webhooks (`seed.ts` ACCESS_COLLECTIONS).
- Encryption: `packages/core/src/ai/secret-box.ts`, AES-256-GCM, key = sha256 of `MCPOCKET_ENCRYPTION_KEY` (≥16 chars), connection id bound as AAD. Missing/short secret → `ConflictError` (409) with `details.reason` `encryption_key_missing` / `encryption_key_invalid`.
- Service `services.aiConnections` (`services/ai-connections.ts`, admin `access:manage`, audit `ai_connection.*`): list/get/create/update/delete/test. Views carry `apiKeyMasked` (`••••abcd`), `hasApiKey`, never the key.
- **For ticket 03:** register endpoint usage in `AI_CONNECTION_DEPENDENTS` (`{ label: "endpoint", count: (repos, id) => repos.aiEndpoints.count({ connectionId: id }) }`); delete then refuses with `409 { details: { dependents: { endpoint: N } } }`. Validate `connectionId` via `repos.aiConnections.get`. Operators (structure:manage) cannot list connections (admin-only) — if the endpoint editor needs a picker for non-admins, add a minimal `{id,name}` listing.
- **For ticket 04:** `resolveAiConnection(repos, connectionId)` → `{ connection, adapter, target }` (decrypts; NOT capability-gated — check execute permission first, never return `target`). Then `adapter.chatCompletion(target, { model, messages, params: { temperature, maxTokens, topP, stop, … }, responseFormat: { type: "json_schema", name, schema }, extraBody }, { timeoutMs })` → `{ id, model, content, finishReason, usage: { promptTokens, completionTokens, totalTokens, cost } | null, raw }`. `usage.cost` is the provider-reported cost (OpenRouter; send `extraBody: { usage: { include: true } }` to get it). Failures throw `ProviderError` (`kind`: http | network | timeout | invalid_response, `status`, `body`, `toJSON()`) — a plain Error, so map it to an AppError yourself. A key that cannot be decrypted throws `ConflictError`.
- Adapter: `packages/core/src/ai/providers/` (`types.ts` interface, `openai-compatible.ts`, `index.ts` registry `getProviderAdapter`; package export `@mcpocket/core/ai/providers`). Tests use `packages/core/src/ai/testing/mock-provider.ts` (local HTTP server, `respond` override, recorded `requests`) — reuse it.
- REST: `app/api/ai/connections` (+ `[id]`, `[id]/test`). Dashboard: `/dashboard/ai/connections` (`components/dashboard/ai-connections-panel.tsx`, actions in `app/dashboard/ai/connections/actions.ts`); sidebar "AI" entry points there (matches `/dashboard/ai/*`) — ticket 07 may repoint it to the endpoints explorer.
