# Steps run in parallel, in rounds

_Proposed, not yet implemented. Spec: `.scratch/parallel-steps/spec.md`._

A **Step** with several outgoing **Transitions** takes exactly one, so two pieces of independent work, such as code and documentation, run one after the other. A **Designer** can now set a **Step** to **fan out**: it starts every Step its Transitions lead to. The graph still starts every Step; no model does.

A **Run** advances in **rounds**: every Step that is due runs at the same time, and the next round is chosen when all of them have ended. A Transition can say that its target **waits**: the target is then held while any other Step due in the next round can still lead to it. It is set on the Transition, so a Step can wait for some of its sources and not for others.

All Steps of a Run keep working in its one worktree.

## Considered Options

- **A Step that starts sub-agents**: needs no change to the graph, but a model would start, brief and judge other models, and nothing would enforce or measure what they did.
- **A join is a Step that waits for all its sources**: a review loop can send work back to one branch only, and the join would wait forever for the other. "Any Step that can still lead here" waits only for work that is under way.
- **Join by plain LangGraph edges**: with branches of different lengths, the target runs once for each arrival (seen with LangGraph 1.7.8). Its deferred nodes wait for all other work, whether or not it leads to the node.
- **Start each Step as soon as its sources end**: faster when branches differ in length, but needs a scheduler of our own in place of LangGraph's, and its pauses and checkpoints.
- **A worktree per branch, merged at the join**: isolates the Steps, but Telemachus would merge Run branches and need an answer for conflicts no Operator asked for. Today its only merge is on `telemachus/benchmarks` ([ADR 0019](0019-benchmark-cases-are-frozen-reference-runs.md)).

## Consequences

- A short branch's next Step doesn't start until the longer branches' current Steps end.
- Steps that run together see each other's half-finished files, and nothing stops them writing the same one. Keeping their work apart is the Designer's job.
- A Run can have several pauses and several Steps in progress, where its record, state and screens assume one.
- The wall time of a Run is no longer the sum of its Steps' times.
