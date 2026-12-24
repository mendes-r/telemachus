# A Kept Context outlives the Visit

A Step in a loop forgets its earlier Visits, and a Context Bound entered from outside starts afresh ([ADR 0010](0010-telemachus-owns-the-context-of-a-context-bound.md)). In a review loop that leaves the drafter not knowing why it wrote what it did. A Designer can now give a Step, or a Context Bound, a **Kept Context**, which lasts for the whole Run: each new Visit continues it. It is off by default, so existing Workflows behave, and measure, as before. Everything else ADR 0010 says of a bound's context holds for it too.

## Considered Options

- **Put the drafter and the reviewer in one Context Bound**: works already, but the reviewer reads all the drafter thought and did, so its review is no longer independent.
- **Allow a Context Bound of one Step**: a bound is Steps that _share_ a context, and one Step shares nothing. It would also still start afresh when entered from outside, which is the very case.
- **Set it on the Transition**, so that one way back continues and another starts afresh: more exact, but what a Step remembers would be spread over the arrows into it. It is only needed when a Step has several ways back that must differ.

## Consequences

- A Step in a Context Bound can't have one of its own: a private context and a shared one could disagree.
- An Output from outside the context is delivered only if it was produced since the Step last read it. That is decided by counting Outputs, not by comparing their text, so the same feedback given twice arrives twice. A bound without a Kept Context still gets such Outputs again on each loop.
- Operator Answers reach the Step's later Visits, through the context.
- The context grows with every Visit, and nothing limits the Visits of a loop.
