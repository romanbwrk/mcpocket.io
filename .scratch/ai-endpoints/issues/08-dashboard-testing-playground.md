# 08: Dashboard: testing playground

Part of **ai-endpoints**.

**What to build:** On an endpoint's page, a playground lets the user enter JSON input (pre-filled with a skeleton from the input schema), run the endpoint, and see the result along with tokens, cost, duration and any error. Each run is a normal execution recorded in history, with a link to it.

**Blocked by:** 04, 07

**Status:** ready-for-agent

- [ ] JSON input editor pre-filled from the input schema; schema issues shown before and after running
- [ ] Run shows progress, then the result (formatted JSON or text), usage, cost and duration
- [ ] Provider and validation errors are displayed clearly
- [ ] Unsaved configuration changes are flagged: the playground runs the saved configuration
- [ ] Link from the run to its execution in history
