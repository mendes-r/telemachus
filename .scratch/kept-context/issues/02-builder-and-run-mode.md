# 02: See a Kept Context on the canvas

**What to build:** A second border around a Step or a Context Bound with a Kept Context, in Builder mode and Run mode, and the messages about it. The switch itself came with 01.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] The second line is solid and neutral, and stays visible when selected, with problems, in every Run status and when marked changed in a Comparison
- [ ] A tooltip and screen-reader text say "Keeps its context between Visits"
- [ ] A warning, not a problem, when no loop leads back to the Step or bound
- [ ] A message says when joining a bound turned a Step's own setting off, and when a Step left alone by a split no longer has the bound's
- [ ] The Run panel says when a Visit continues the Step's own earlier Visits
- [ ] The Guide's know-how covers the border, the warning and the messages, and its test passes
- [ ] `npm run check` and `npm run test:e2e` pass
