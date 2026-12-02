# 05: Sequences and Output visibility

**What to build:** A Workflow can contain several Steps joined by Transitions in a sequence. Each Step declares its Outputs, as text or as JSON with a schema. A Step receives only the Outputs of the Steps whose Transitions lead directly to it, plus any earlier Step's Output it explicitly declares by name. Only the first Step receives the Run Inputs. A Run moves only along declared Transitions: Steps are never tools the model can call. The Run view shows which Step is active and each Step's Output.

**Blocked by:** 04: Run a one-Step Workflow

**Status:** resolved

- [x] Multi-Step sequences run in the order of their Transitions
- [x] Steps declare text or JSON-schema Outputs; JSON Outputs are produced as structured output
- [x] A Step's context contains only its direct predecessors' Outputs and the Outputs it explicitly declares by name
- [x] Only the first Step receives the Run Inputs
- [x] A scripted model that tries to address or invoke another Step has no effect on the order
- [x] The Run view shows progress Step by Step, with each Step's Output
- [x] Engine tests assert exactly what context each Step received

## Comments

Implemented and merged on `integration/telemachus-v1`; code review fixes in `fix/code-review`.
