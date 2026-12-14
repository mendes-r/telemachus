# Making Benchmark Cases from a Run and by hand

Status: resolved

See [spec](../spec.md).

- [x] In the Run view, "Make a Benchmark Case from this Run" creates a Case from the Run's base commit and Run Inputs, in a chosen Benchmark. The Designer then sets the Grader.
- [x] In Benchmark mode, Designers can create a Benchmark (name and Run Inputs), and add, edit and delete Cases: commit, Run Inputs, Grader and optional reference.
- [x] Changes are written as plain YAML for the Designer to commit. Telemachus never commits.
- [x] Engine and server tests cover creating a Case from a Run, and the round trip of the file format.
