# 02: Provider connections (REST + dashboard)

Part of **ai-endpoints**.

**What to build:** An admin can register **provider connections**: any OpenAI-compatible API (OpenRouter, OpenAI, Groq, Together, Ollama, vLLM, …). A connection is a name, a base URL and a bearer API key. Endpoints (ticket 03) reference a connection instead of a hard-coded provider, so one key serves many endpoints and is rotated in one place.

Calls go through a provider adapter interface; this ticket ships the single **OpenAI-compatible** adapter (`/chat/completions`, `/models`, `Authorization: Bearer <key>`). The interface leaves room for non-compatible adapters later.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Create, list, get, update, delete connections via REST; requires `access:manage` (admin)
- [ ] The API key is encrypted at rest with a server secret from the environment, never returned in plain text (masked, e.g. last 4 chars); updating without a new key keeps the old one
- [ ] Missing encryption secret → connections cannot be created, with a clear error; documented in `.env.example` and README
- [ ] "Test connection" calls the provider's `/models` and reports success or the provider's error
- [ ] Base URL is validated (http/https); optional extra headers are allowed (e.g. OpenRouter's `HTTP-Referer`)
- [ ] Deleting a connection that endpoints still use is refused with the count of dependent endpoints
- [ ] Dashboard page under AI to manage connections, including test-connection feedback
- [ ] Works on json, sqlite and mongo storage; adapter tests use a mocked HTTP server, never a real provider
