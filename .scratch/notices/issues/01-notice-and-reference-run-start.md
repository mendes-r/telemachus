# 01: Notice component, and the Reference Run start shows its errors up front

**What to build:** A shared **Notice** (levels info, warning, error) that takes part in normal layout, never covers a control, is announced to assistive technology (errors and warnings assertively, infos politely), can be dismissed, and is scrolled into view when it appears. Errors stay until dismissed or fixed; infos may go away on their own. Use it first for the reported bug: in Run mode, "Start as Reference Run" is disabled with a visible reason beside it when no model is set for the benchmark, and an attempted start shows the error as a Notice at the top of the panel, in view without scrolling. Add **Notice** to GLOSSARY.md.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [x] A UI render test covers each level, dismissal, persistence of errors and the announcement role
- [ ] With no model set, "Start as Reference Run" is disabled and the reason is visible next to it
- [x] An attempted start shows the error in view without scrolling, not overlapping the buttons (one e2e in the smoke suite)
- [x] GLOSSARY.md defines Notice, with no implementation detail
- [x] `npm run check` and `npm run test:e2e` pass

**Not met as written:** the criterion "'Start as Reference Run' is disabled" is not done. The button stays enabled, because a command Grader needs no judge, and the Reference Run e2e starts one on a Workflow with no Benchmark. Instead the judge Grader kind is disabled, and a warning Notice beside the criteria says why. The Operator should confirm this, or say that the button should be disabled.
