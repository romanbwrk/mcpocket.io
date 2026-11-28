# 01: Prefactor: folders can hold more than one kind of leaf

Part of **ai-endpoints** (source: `_dev/feature-aicall.md`).

**What to build:** Today a folder's only leaves are tubes: the explorer tree, recursive folder delete, the "folder is not empty" check, and access-scope resolution (folder subtree inheritance plus single `tubeIds`) all assume it. Generalise these so a second leaf kind (AI endpoints, ticket 03) can be added without copy-pasting tube logic. No user-visible behaviour change.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] The folder tree / explorer model can carry more than one leaf kind; tubes still render exactly as before
- [ ] Recursive folder delete and the non-empty check go through a single place that a new leaf kind can plug into
- [ ] Scope resolution (ancestors of scoped leaves become visible, subtree inheritance) is expressed per leaf kind, not hard-wired to tubes
- [ ] All existing folder, tube, access and MCP tests pass unchanged on json, sqlite and mongo storage
