# 02: Turn a Kept Context on in Builder mode, and see it on the canvas

**What to build:** A "Keep context between Visits" switch in the settings of a Step and of a Context Bound, and a second border around either on the canvas, in Builder mode and Run mode.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] The switch turns it on and off for a Step and for a bound; a Step in a bound points to its bound instead
- [ ] The second line is solid and neutral, and stays visible when selected, with problems, in every Run status and when marked changed in a Comparison
- [ ] A tooltip and screen-reader text say "Keeps its context between Visits"
- [ ] "Starts a fresh context" is not shown on a Transition into a bound that has it
- [ ] A warning, not a problem, when no loop leads back to the Step or bound
- [ ] Joining a bound turns the Step's own setting off and says so; a split bound's pieces keep the setting, and a Step left alone is said to have it off
- [ ] The Run panel says when a Visit continues the Step's own earlier Visits
- [ ] The Guide's know-how covers it, and its test passes
- [ ] `npm run check` and `npm run test:e2e` pass
