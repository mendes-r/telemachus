# Example Benchmarks

Portable [Benchmarks](../../docs/benchmarks.md): each folder here carries everything its Cases start from, so it runs in any Workspace.

## code-tasks

Five small coding tasks in plain JavaScript, each graded by a hidden test and with a reference patch:

| Case                  | Kind        | The task                                                          |
| --------------------- | ----------- | ----------------------------------------------------------------- |
| `paginate-off-by-one` | fix a bug   | `paginate` counts pages from 0, and takes bad pages without error |
| `slugify`             | write it    | a stub that has to become `slugify`                               |
| `csv-quoted-commas`   | fix a bug   | a CSV line splitter that breaks quoted fields                     |
| `retry-attempts`      | fix a bug   | `retry` makes one attempt too few and returns `undefined`         |
| `group-by`            | add feature | `groupBy` next to an existing `chunk`                             |

Each Case gives the Workflow one Run Input, `task`, the description of what to do, and grades the result by running its hidden test with `node --test`. It needs no install and no network, so the Benchmark lists no hosts or environment variables. Each Trial's time limit is 20 minutes.

### Use it

1. Copy the folder into the Workspace you want to compare Workflows in, and commit it:

   ```
   cp -R examples/benchmarks/code-tasks <your Workspace>/.telemachus/benchmarks/
   git -C <your Workspace> add .telemachus/benchmarks/code-tasks
   git -C <your Workspace> commit -m "Add the code-tasks Benchmark"
   ```

2. Both Workflows to compare must declare the Run Input `task` (type `string`), work on the files of the repository they are in, and run to a Step that has `files: { write: true }`. A Workflow of one Step that is told to do the `task` is enough to start with. A Step with `shell: true` can run `node --test` to check its work.
3. In Benchmark mode, pick **code-tasks** and **Check Graders**. Every Case should show that the Grader fails on the untouched start and passes on the reference. Then start a Benchmark Run with the two Workflow Versions.

### Notes

- A Trial's tools are confined (see [Trial Confinement](../../docs/benchmarks.md#trial-confinement)). `node` must be reachable on `PATH`: the Node that runs Telemachus is, and so are the system's. A Node kept in your home folder by a version manager other than that one may not be.
- The tasks are deliberately small and the hidden tests only check what each task says, so two good Workflows will often both pass them all, and the verdict will say there is no meaningful difference. They show whether a Workflow can do the basics, and catch one that breaks them. To tell good Workflows apart, add Cases from your own work (**Make a Benchmark Case from this Run**, with Starting Files).
- Telemachus's own tests run the Grader check on this Benchmark (`test/engine/example-benchmarks.test.ts`), so a broken reference or hidden test is caught there.
