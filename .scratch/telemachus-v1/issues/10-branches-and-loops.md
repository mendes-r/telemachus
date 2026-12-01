# 10: Branches and loops

**What to build:** A Step can have several outgoing Transitions, and Transitions can lead back to earlier Steps. When a Step has more than one outgoing Transition, its structured output includes a `next` field limited to the target Steps of its declared Transitions. The model chooses, but only among edges that exist. Loops (for example implement → review → implement) work, and the Run view shows the path taken, including repeated visits to a Step.

**Blocked by:** 05: Sequences and Output visibility

**Status:** ready-for-agent

- [ ] Steps with several outgoing Transitions produce a `next` value limited to their declared targets
- [ ] An undeclared `next` value is impossible to act on; the Step is retried with feedback as an invalid Output
- [ ] Transitions back to earlier Steps work, and Output visibility still follows the direct-predecessor rule on each visit
- [ ] The Run view shows the path taken, including repeated Steps
- [ ] Engine tests script both valid and invalid branch choices and a loop that exits
