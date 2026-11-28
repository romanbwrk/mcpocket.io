# 07: Dashboard: endpoints in the explorer + configuration editor

Part of **ai-endpoints**.

**What to build:** In the dashboard, AI endpoints appear in the sidebar folder tree next to tubes (distinct icon). Users can create an endpoint in a folder or at the root, open it, and edit its configuration: name, slug, description, system prompt, connection picker, model, generation parameters, input/output schemas and pricing. They can move and delete endpoints.

**Blocked by:** 03

**Status:** done

- [x] Endpoints show in the tree, can be selected, and the selected one is revealed on deep links
- [x] "New endpoint" is available at root and in folder menus alongside "New tube"
- [x] Editor with a JSON editor for the schemas; schema errors are shown inline on save
- [x] Connection picker lists connections; the editor explains when none exist and links to connection management
- [x] Move and delete with confirmation; recursive folder delete includes endpoints in its warning
- [x] Controls are hidden or disabled for users without permission

**Notes (implementation):**
- Route: `/dashboard/endpoints/[id]` (`app/dashboard/endpoints/[id]/page.tsx` + `loading.tsx`), mirroring `/dashboard/tubes/[id]`. `[id]` may be the slug; it redirects to the id URL so the explorer can highlight the leaf. `endpointHref(id)` / `activeEndpointId(pathname)` live in `lib/dashboard/ai-endpoints.ts`.
- Page structure: `EndpointHeader` (`components/dashboard/endpoint-header.tsx`, server: `loadEndpoint` → 404 page, breadcrumb, badges, Move/Delete via `EndpointActions`, tab nav) + `EndpointEditor` (`components/dashboard/endpoint-editor.tsx`, client: General / Model / System prompt / Schemas (`JsonEditor`) / Pricing cards, sticky Save/Discard bar showing "Unsaved changes"). Form ↔ service mapping and service-error → field mapping (`endpointErrorFields`: `inputSchema.*`, `outputSchema.*`, `params.*`, `pricing.*`, `connectionId`, slug conflict) are in `lib/dashboard/ai-endpoints.ts` (tested).
- **Tickets 08 / 09:** add a tab to `TABS` / `EndpointTab` in `endpoint-header.tsx` (`"playground"`, `"history"`; `tabHref` already builds `/dashboard/endpoints/<id>/<tab>`) and create `app/dashboard/endpoints/[id]/playground/page.tsx` / `history/page.tsx` that render `<EndpointHeader active="…">` + their content (same shape as the configuration page). The playground runs the saved configuration; if it should flag unsaved editor changes, lift the editor's `dirty` state (computed in `EndpointEditor` from `endpointFormFields(endpoint)` vs the form) — e.g. render the playground on the configuration page below the editor, or keep the draft in a small client store keyed by endpoint id.
- Explorer: `ExplorerProvider` now carries `rootEndpoints` and `permissions` (`DashboardPermissions` from `lib/dashboard/permissions.ts`: `manageStructure`, `manageAccess`, derived from the actor's role in `app/dashboard/layout.tsx`). `folder-tree.tsx` renders `EndpointNode`s (icon `EndpointIcon` = lucide `BrainCircuitIcon`, `components/dashboard/endpoint-icon.ts`) after tubes, reveals the active endpoint via `leafAncestorIds(tree, "endpoint", id)`, and offers "New endpoint" (root row + folder ⋯ menu) and Move/Delete (endpoint ⋯ menu) only with `manageStructure`. Dialog kinds `createEndpoint` (`components/dashboard/endpoint-create-form.tsx`: folder, name, optional slug, connection, model, description → opens the endpoint page), `moveEndpoint`, `deleteEndpoint`. The folder delete warning counts endpoints (`describeContents` moved to `lib/dashboard/explorer.ts`).
- Connection picker: `components/dashboard/endpoint-connection-picker.tsx` (`ConnectionPicker`, `useConnectionOptions` via `listAiConnectionOptionsAction` → `aiConnections.options()`); with no connections it explains why and links to `/dashboard/ai/connections` for admins (others: "ask an admin"). A deleted connection stays visible as "Unknown connection".
- Server actions (`app/dashboard/actions.ts`): `createEndpointAction`, `updateEndpointAction`, `moveEndpointAction`, `deleteEndpointAction`, `listAiConnectionOptionsAction`; covered in `app/dashboard/actions.test.ts`.
- Not done (optional): endpoint picker in the API key form; the sidebar "AI" entry still points to connections. The dashboard session is always admin today, so the permission gating is in place but only observable with a non-admin actor.

