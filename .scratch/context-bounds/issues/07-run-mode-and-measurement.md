# 07: Context Bounds in Run mode and measurement

**What to build:** An Operator watching a Run, and a Designer comparing **Workflow Versions**, can see what a **Context Bound** did:

- The Run graph in **Run mode** draws the same dashed-border boxes.
- The **Run panel** shows each Step's own part only, with "Continues the context of Step <id>" on Steps that inherited a context.
- Each Step's input tokens are measured split into inherited and own. Performance shows the effect of adding or removing a bound between Workflow Versions.
- An **Eval** judges only a Step's own part and its Output, so scores stay comparable with or without a bound.

See the spec (`../spec.md`).

**Blocked by:** 01 (Tracer bullet)

**Status:** ready-for-agent

- [ ] The Run graph shows the dashed box around a bound's Steps. Covered by a Playwright test.
- [ ] The Run panel shows "Continues the context of Step <id>" and doesn't repeat the inherited transcript.
- [ ] The Run record holds inherited and own input tokens per Step, and Performance aggregates them.
- [ ] Through the engine: an Eval's judge receives only the Step's own part and Output.
- [ ] `npm run check` and `npm run test:e2e` pass.
