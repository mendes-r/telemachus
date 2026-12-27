# 07: Run mode, and turning it on

**What to build:** The Operator can follow several Steps at once and decide what each waits for, as the spec's Run mode section says. Then Workflows with Parallel Paths may run.

`run-timeline-model.ts` ends a Visit when the next one starts, and `run-feed.ts` opens only the newest section.

**Blocked by:** 03, 04, 05, 06

**Status:** open

- [ ] The graph, timeline and panel show Steps that overlap.
- [ ] What waits is pinned one at a time with its count. A comment or Answer being typed is kept when moving between them.
- [ ] A decision that waits for other paths says so.
- [ ] A path's kept changes can be read for a Run that ended before joining.
- [ ] The test option is removed, and validation accepts Parallel Paths.
- [ ] The glossary's Transition, Output Field and Guard, ADR 0011 and the README describe what is now true.
- [ ] `npm run check` and `npm run test:e2e` pass.
