# 02: Create and edit Context Bounds in Builder mode

**What to build:** A Designer creates and edits **Context Bounds** on the canvas instead of in the Workflow file. Select two or more Steps and choose **Share context**. The action is disabled, with the reason, when the selection is fewer than two Steps, isn't connected by Transitions, or includes a Step already in another bound. Clicking the dashed box selects the bound so it can be renamed or deleted. Deleting a bound leaves its Steps and Transitions untouched. The Step panel shows which bound the Step is in and can remove it from that bound. When deleting a Step or Transition disconnects a bound, the bound is split into its connected pieces, any piece left with one Step is removed, and the Designer is told what changed. A Transition entering a bound from a Step outside it is marked "Starts a fresh context". See the spec (`../spec.md`).

**Blocked by:** 01 (Tracer bullet)

**Status:** ready-for-agent

- [ ] **Share context** creates a bound from a valid selection, and is disabled with a reason for each invalid one.
- [ ] The box can be selected, renamed and deleted. Deleting it changes no Step or Transition.
- [ ] The Step panel shows the Step's bound and removes the Step from it. If that leaves one Step, the bound is removed.
- [ ] The Workflow document model splits or removes bounds when Steps or Transitions are deleted, and reports the change. Covered by the Workflow document tests.
- [ ] Transitions entering a bound from outside are marked "Starts a fresh context".
- [ ] A Playwright test selects Steps, chooses **Share context**, sees the dashed box and moves a Step to see the box follow.
- [ ] The Guide's know-how describes the new controls in bold labels, and the know-how test passes.
- [ ] `npm run check` and `npm run test:e2e` pass.
