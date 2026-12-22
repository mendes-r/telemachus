# Run mode shows an Output's fields, and why a branch was taken

Status: ready-for-agent

Follow-up to ADR 0011. Builder mode now declares Output Fields; Run mode still shows a structured Output as raw JSON, in the Step's feed, the approval box and Performance.

- [ ] A structured Output is shown as labelled fields in the Run panel, the pending approval and Performance. A long text keeps its line breaks.
- [ ] A free-text Output is shown as it is today.
- [ ] After a branching Step, the Run panel says which Step it went to and the value that took it there.
- [ ] After a branching Step, the Run panel also says which fields were handed on, once a Transition can select them ([ADR 0021](../../../docs/adr/0021-a-transition-selects-the-output-fields-it-hands-on.md)).
