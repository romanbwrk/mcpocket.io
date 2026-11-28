# 07: Dashboard: endpoints in the explorer + configuration editor

Part of **ai-endpoints**.

**What to build:** In the dashboard, AI endpoints appear in the sidebar folder tree next to tubes (distinct icon). Users can create an endpoint in a folder or at the root, open it, and edit its configuration: name, slug, description, system prompt, connection picker, model, generation parameters, input/output schemas and pricing. They can move and delete endpoints.

**Blocked by:** 03

**Status:** ready-for-agent

- [ ] Endpoints show in the tree, can be selected, and the selected one is revealed on deep links
- [ ] "New endpoint" is available at root and in folder menus alongside "New tube"
- [ ] Editor with a JSON editor for the schemas; schema errors are shown inline on save
- [ ] Connection picker lists connections; the editor explains when none exist and links to connection management
- [ ] Move and delete with confirmation; recursive folder delete includes endpoints in its warning
- [ ] Controls are hidden or disabled for users without permission
