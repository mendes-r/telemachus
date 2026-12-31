# A Step declares Output Fields, and one of them decides the Transition

> Changed by [ADR 0024](0024-parallel-paths-start-at-one-step-and-meet-at-one-step.md): a value may take several **Transitions**, a field of several choices may decide, and without `decidedBy` every **Transition** is taken. **Transitions** taken together start **Parallel Paths**. What follows is as first decided.

A Step's structured Output used to be a JSON schema the Designer typed by hand, checked only when a Transition carried the output-schema Guard. Branching needed a `next` property in which the model named the next Step. Nothing on screen said how a branch was chosen.

A Step now declares **Output Fields** in Telemachus's own format. The JSON schema the model needs is generated from them. A Step with several Transitions names one required choice or yes/no field in `decidedBy`, and each Transition lists the values that take it in `when`. Declared fields are always checked, and the output-schema Guard is gone: Operator approval is the only Guard.

```yaml
steps:
  - id: review
    output:
      fields:
        - { name: verdict, type: choice, options: [pass, revise] }
    decidedBy: verdict
transitions:
  - { from: review, to: draft, when: [revise] }
  - { from: review, to: publish, when: [pass] }
```

## Why

- The format is read only by Telemachus, so nothing is gained by it being JSON Schema, and a form over JSON Schema would have to cope with schemas it can't show.
- The model still makes the judgement, by choosing a value. Which Step that leads to is the Designer's, visible on the graph, and checked before a Run: every value takes exactly one Transition.

## Consequences

- Fields are deliberately less expressive than JSON Schema: no objects outside a list's items, one level of items, no constraints such as lengths or patterns, no integer type.
- Old files are converted when read (`legacy-workflow.ts`) and rewritten only when the Designer saves a change. `integer` becomes a number, and a schema with no properties becomes free text, both looser than before. A schema that was declared but unguarded is now checked. A schema the fields can't express makes the Workflow invalid, naming the Step and the keyword.
- A branching Step can't have a free-text Output: the editor offers to add a text field and a deciding field.
