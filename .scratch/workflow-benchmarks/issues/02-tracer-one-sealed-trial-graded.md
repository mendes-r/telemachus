# Tracer bullet: one sealed Trial on one Benchmark Case, graded and recorded

Status: blocked by 01

See [spec](../spec.md) and [ADR 0015](../../../docs/adr/0015-trials-run-in-sealed-history-free-repositories.md). This is the thinnest path through every layer. Benchmark mode exists and can start a Benchmark Run with K = 1 on one Case, with a command Grader, and show a raw grade. There is no statistics yet.

- [ ] Benchmarks are read from `.telemachus/benchmarks/<name>/` at a commit:
  - a Benchmark file declaring its Run Inputs
  - one YAML file per Case: commit, Run Inputs, command Grader, optional reference
  - hidden files

  An uncommitted Benchmark is refused, naming the files.
- [ ] A Trial repository is a single parentless commit:
  - the Case commit's tree
  - the Workflow Version's Workflow file, declared skills and Model Profiles file laid over it
  - `.telemachus/benchmarks/` and `.telemachus/runs/` removed
  - `AGENTS.md` and MCP config from the Case commit

  It lives under `.telemachus/trials/`, git-ignored.
- [ ] The Run engine can start a Run in a given repository at a given Workflow Version. Every other Run behaviour is unchanged.
- [ ] The Trial runs with answering off and Guards approved automatically, and each approval is recorded as made by the Benchmark Run.
- [ ] Command Grader:
  - runs after the Trial, in its repository
  - hidden files copied in first
  - timeout, default 10 minutes
  - exit 0 gives a grade of 1, and a last output line `{"score": x}` overrides it
  - its output is kept
- [ ] A Benchmark Run record (local, git-ignored JSON) holds the Trial's Run id, grade, diff against the Case commit and Grader output. The Trial repository is deleted afterwards unless "keep Trial repositories" is set.
- [ ] Trials are marked in their Run record and left out of Run mode's lists and Performance.
- [ ] Benchmark mode is a third mode-toggle button. It has a minimal screen to pick a Benchmark and two Workflow Versions, start, and see each Trial's grade, with a link to the Trial in the Run view.
- [ ] Tests:
  - **Sealing, at the engine seam:** a scripted Step runs `git log --all`, `git show` and reads `.telemachus/benchmarks`, and sees one commit and no Benchmark files.
  - **Grading:** pass, fail and a printed score.
  - **Refusals:** an uncommitted Benchmark is refused.
  - **Trial lists:** Trials stay out of the Run list.
  - **Server route:** tested through the app's request helper.
