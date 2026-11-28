# 01: Prefactor: folders can hold more than one kind of leaf

Part of **ai-endpoints** (source: `_dev/feature-aicall.md`).

**What to build:** Today a folder's only leaves are tubes: the explorer tree, recursive folder delete, the "folder is not empty" check, and access-scope resolution (folder subtree inheritance plus single `tubeIds`) all assume it. Generalise these so a second leaf kind (AI endpoints, ticket 03) can be added without copy-pasting tube logic. No user-visible behaviour change.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] The folder tree / explorer model can carry more than one leaf kind; tubes still render exactly as before
- [x] Recursive folder delete and the non-empty check go through a single place that a new leaf kind can plug into
- [x] Scope resolution (ancestors of scoped leaves become visible, subtree inheritance) is expressed per leaf kind, not hard-wired to tubes
- [x] All existing folder, tube, access and MCP tests pass unchanged on json, sqlite and mongo storage

**Notes (implementation):** Leaf kinds are declared in `packages/core/src/domain/leaf-kinds.ts` (`LeafEntities`, `LEAF_KIND_META`) and get storage ops in `packages/core/src/services/leaves.ts` (`LEAF_KIND_OPS`). Folder tree/hierarchy, non-empty check, recursive delete, `buildScopeView` (`canAccessLeaf`), API key scope validation and the dashboard explorer DTOs (`lib/dashboard/explorer.ts`) iterate over the registered kinds. `packages/core/src/services/leaves.test.ts` covers the plumbing on json, sqlite and mongo (`MONGODB_TEST_URI`).
