# 01: The engine hands on only the fields a Transition names

**What to build:** A **Transition** out of a branching **Step** may carry `handsOn`, a list of **Output Field** names. The next **Step** receives only those fields of that **Output**. See [ADR 0021](../../../docs/adr/0021-a-transition-selects-the-output-fields-it-hands-on.md).

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Without `handsOn`, or with every field named, a Run behaves exactly as today
- [ ] The target receives only the named top-level fields, as JSON; a list is handed on whole
- [ ] The selection also applies when the Run reached the target over another Transition; a named field left empty is omitted
- [ ] A named field missing when its Transition is taken fails the attempt, naming the field and the deciding value, and the Step is retried
- [ ] The model is told before it answers which fields each deciding value needs, on API and Subscription Providers
- [ ] `handsOn: []` hands on nothing: the target isn't given that Step's Output at all
- [ ] `handsOn` is ignored when the Step has one Transition, and between two Steps of one Context Bound; neither makes its fields required
- [ ] A name the Step doesn't declare is a problem on the Transition and blocks a Run, wherever `handsOn` applies
- [ ] A non-blocking warning says when a Transition hands on nothing
- [ ] The Run record, approval request and rejection feedback keep the whole Output
- [ ] `npm run check` passes
