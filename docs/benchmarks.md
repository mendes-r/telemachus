# Benchmarks

A Benchmark is a folder under `.telemachus/benchmarks/`, committed with the Workspace:

```
.telemachus/benchmarks/parser/
  benchmark.yaml        name and Run Inputs
  cases/quoting.yaml    one Benchmark Case
  cases/quoting/...     its hidden files
```

`benchmark.yaml` declares Run Inputs the way a Workflow does:

```yaml
name: Parser fixes
inputs:
  - { name: issue, type: string }
```

A Benchmark Case names the commit it starts from, its Run Inputs and its Grader:

```yaml
commit: 4f2a91c0d7e6b5a4938271605f4e3d2c1b0a9f8e # a commit id, not a branch or HEAD
inputs:
  issue: Quoted fields lose their commas.
grader:
  type: command
  setup: npm ci # optional
  run: npx vitest run hidden
  timeoutSeconds: 600 # the default, for setup and run together
```

`reference` may also be given, as `{ commit: <id> }` or `{ patch: <text> }`. It is read but not used yet.

## Making them in Telemachus

In Benchmark mode you create a Benchmark (its name and Run Inputs), and add, change and delete its Benchmark Cases. **Make a Benchmark Case from this Run**, in the Run view, adds a Case with the commit the Run started from and its Run Inputs, which must be the ones the Benchmark declares. The Case has no `grader` until you give it one, and a Benchmark Run is refused until then. Uncommitted changes to the Workspace were not part of that Run, so they are not part of the Case.

Telemachus writes the files above and never commits them. What you give as a commit, such as `HEAD` or a branch, is written as its full id. Saving rewrites the file, so comments in it are lost. Hidden files are not uploaded: put them in `cases/<case>/` yourself. Deleting a Case deletes them too.

## Grading

When a Trial succeeds, the Case's hidden files are copied into its Trial repository (`cases/quoting/hidden/x.test.ts` becomes `hidden/x.test.ts`), and `setup` and `run` are run there with a POSIX shell. Exit code 0 is a grade of 1 and any other a grade of 0. A last line of standard output of the form `{"score": 0.5}`, from 0 to 1, overrides the exit code. A failed setup or a timeout is a grade of 0. A Trial whose Run fails or pauses gets no grade.

## What a Trial sees

A Trial repository holds one commit: the Case commit's tree, with the Workflow Version's Workflow file, declared skills and Model Profiles laid over it, and without the Benchmarks and Run records. `AGENTS.md` and the MCP configuration are the Case commit's. It has no dependencies installed beyond what is committed. See [ADR 0015](adr/0015-trials-run-in-sealed-history-free-repositories.md).

This seals git history and the Trial repository's files, not the machine. A Step granted a shell can still leave the repository by path, and read the Workspace. So can anything a Grader runs.

Results are kept in `.telemachus/benchmark-runs/` and Trial repositories in `.telemachus/trials/`, both git-ignored.
