# A Transition selects the Output Fields it hands on

A branching **Step** often declares **Output Fields** meant for one branch only: a draft for the **Step** that finishes, a summary of changes for the **Step** that revises. Every next **Step** used to receive the whole **Output**. A **Transition** out of a branching **Step** may now name the fields it hands on, in `handsOn`. Without it, everything is handed on, as before.

```yaml
transitions:
  - { from: review, to: finish, when: [finish], handsOn: [draft] }
  - { from: review, to: draft, when: [draft], handsOn: [draft, summary] }
```

The selection says what the target may read from the source, not what travels along the **Transition** when it is taken. A **Step** receives the latest **Output** of every **Step** with a **Transition** into it, whichever way the **Run** arrived, so the selection applies even when another **Transition** was taken.

## Considered Options

- **Deliver an Output only along the Transition taken**: simpler to explain, but a **Step** that relies on an **Output** from further back, over a **Transition** not taken this time, would lose it, which changes existing **Workflows**.
- **One text field whose description says what to write for each value**: needs no feature, but nothing checks it and the graph doesn't show it.
- **A selection on every Transition**: a **Step** with one way out can declare only what the next **Step** needs, so a selection there adds a setting and no ability.
- **A selection inside a Context Bound**: the later **Step** already remembers the whole **Output**. Hiding part of it would mean rewriting the shared transcript, against [ADR 0010](0010-telemachus-owns-the-context-of-a-context-bound.md).

## Consequences

- A field a **Transition** names must be filled in when that **Transition** is taken, even if it is declared optional; otherwise the **Step** is retried, as for any mismatch. So a field only one branch needs is declared optional, and the model needn't write it for the others. When the **Transition** was not taken, a named field left empty is omitted.
- Naming every field means the same as naming none: all are handed on, and only fields declared required must be filled in. Otherwise two **Transitions** with the same boxes ticked would behave differently.
- `handsOn: []` hands on nothing. It is allowed, with a warning that doesn't block a **Run**.
- `handsOn` is kept but ignored when the **Step** no longer branches, as `when` is, and between two **Steps** of one **Context Bound**.
- A **Step** still doesn't see its own earlier **Output** when a loop returns to it, unless it has a Kept Context ([ADR 0023](0023-a-kept-context-outlives-the-visit.md)). A branch that sends work back for revision must hand on the work as well as the comments, unless it is in a file, a shared context or that Kept Context.
- An **Operator** approving a **Transition** still sees the whole **Output**, with the fields handed on marked.
