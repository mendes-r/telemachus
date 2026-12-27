# Parallel Paths start at one Step and meet at one Step

A **Run** worked on one **Step** at a time. A **Step** with several **Transitions** may now start several **Parallel Paths**, and all of them must meet at one **Joining Step**, which waits for every path that was started. Choices and loops are allowed inside a path, but the only way out of it is into the **Joining Step**. This is checked before a **Run**, so a **Run** can't wait for a path that never arrives, and no **Step** is started twice at once.

Which paths start is still the **Designer**'s, drawn on the graph:

- With no deciding field, every **Transition** is taken.
- With a choice or yes/no field, every **Transition** of the one value is taken. A value may now take several.
- With a field of several choices, every **Transition** of each value the model picked is taken. It must pick at least one.

This changes [ADR 0011](0011-output-fields-decide-transitions.md), where every value took exactly one **Transition** and several **Transitions** without a deciding field were an error.

## Considered Options

- **Say on each Transition whether its target waits for it**: more flexible, and allows "the first to arrive wins". But a **Transition** that waits for a path which went elsewhere waits for ever, and one that doesn't wait can start a **Step** that is already running.
- **A parallel node on the graph**: explicit, but it is a node that is not a **Step**, for what the **Transitions** already say.
- **Repeating one Step over a list found during the Run**: a different feature. It needs several **Visits** to one **Step** at the same time, and the graph can't show how many.
- **One flat LangGraph graph**: LangGraph runs it in lockstep, so the second **Step** of a fast path waits for the first **Step** of a slow one. Tried on 1.7.8. Each **Parallel Path** is therefore a subgraph, which goes at its own pace.
- **A scheduler of our own**: would let a path go on the moment the **Operator** approves. It would replace the checkpoints and pauses LangGraph gives, for a shorter wait.

## Consequences

- When a path waits on an approval, a limit or its attempts, the others go on. The **Operator** may decide at once, but LangGraph resumes a path only when no other is running, so the decision takes effect then. The **Run** is paused only once every path has arrived or waits.
- A **Step** that fails the **Run** stops the other paths at once.
- If any **Transition** that would be taken from the starting **Step** needs approval, one approval covers its whole **Output**, and no path starts before it. Otherwise a rejection would run the **Step** again while its old **Output** was in use.
- The **Joining Step** receives **Outputs** only from the paths started this time. Any other **Step** still receives the latest **Output** of every **Step** with a **Transition** into it ([ADR 0021](0021-a-transition-selects-the-output-fields-it-hands-on.md)).
- The starting **Step** has no **Transition** to the **Joining Step**. What the **Joining Step** needs of its **Output**, a path must hand on.
- A **Context Bound** lies wholly inside one path or wholly outside them all: two **Steps** can't add to one context at the same time.
- A path can't start paths of its own. Nothing limits how many run at once: the **Designer** draws each one.
- A **Step**'s measured times no longer add up to how long the **Run** worked. The time in which at least one **Step** was working is measured apart, and it is what **Measurements** compare as duration.
