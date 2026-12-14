# Comparing different Workflows, and the Output Field Grader

Status: blocked by 03

See [spec](../spec.md).

- [ ] Baseline and candidate may be Workflow Versions of different Workflows.
- [ ] Compatibility checks before start:
  - each Workflow declares the Benchmark's Run Inputs, with the same names and kinds
  - for an output-field Grader, every Step a Workflow can end on declares the field

  Each mismatch is listed.
- [ ] Output Field Grader: it reads the named field from the Output of the Step the Trial ended on. Choices, yes/no and numbers use exact match; text uses exact match or a pattern. It gives a grade of 1 or 0.
- [ ] Engine tests cover each mismatch, a passing comparison across two Workflows, and each field kind.
