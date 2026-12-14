# Making Benchmark Cases from a Run and by hand

Status: blocked by 02

See [spec](../spec.md).

- [ ] In the Run view, "Make a Benchmark Case from this Run" creates a Case from the Run's base commit and Run Inputs, in a chosen Benchmark. The Designer then sets the Grader.
- [ ] In Benchmark mode, Designers can create a Benchmark (name and Run Inputs), and add, edit and delete Cases: commit, Run Inputs, Grader and optional reference.
- [ ] Changes are written as plain YAML for the Designer to commit. Telemachus never commits.
- [ ] Engine and server tests cover creating a Case from a Run, and the round trip of the file format.
