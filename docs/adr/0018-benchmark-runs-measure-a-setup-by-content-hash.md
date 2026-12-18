# Benchmark Runs measure a Setup by content hash and are kept outside the Workflow file

A **Benchmark Run** used to compare two committed **Workflow Versions** and refused any uncommitted file, which a **Designer** who keeps tweaking a **Workflow** can hardly meet. It now measures one **Setup**: the Workflow file, declared skills and named **Model Profiles** as the working copy has them when it starts, identified by a hash of their content and stored whole with the result. A **Comparison** of two stored **Benchmark Runs** is made later, with its own **Margin** and **Guardrails**. The result is kept in `.telemachus/benchmark-results/<workflow>/`, a small summary that may be committed and the heavy **Trial** detail kept local, not in the Workflow file.

## Considered Options

- **Require a commit, as before**: keeps a **Workflow Version** as the only identity, but every small tweak then needs a commit before it can be measured.
- **Append the results to the Workflow YAML**: results would travel with the file, but writing one changes the file and so its hash, results are large, every **Trial repository** has the Workflow file laid over it ([ADR 0020](0020-trials-see-history-up-to-the-case-commit.md)) and would show a **Trial** earlier answers and grades, and every tweak and result would conflict in the same file.

## Consequences

- **Margin** can no longer be fixed before the **Trials** run. A **Comparison** is stored with the values it used, and one made again with other values leaves the earlier **Verdict** in view.
- A **Comparison** pairs only **Benchmark Cases** and **Graders** whose hashes match on both sides, and excludes the rest.
- A **Workflow Version** is a **Setup** that was committed. ADR 0016 still decides what a **Setup** contains.
- **Benchmark Runs** recorded with two sides stay readable as legacy **Comparisons** and can't be compared again.

## Partly superseded by ADR 0019

A **Setup** may also be read from a chosen commit, and is no longer copied whole with each **Benchmark Run**: one from a commit is kept as that commit's id, one from the working copy as a git tree. **Benchmark Run** summaries live on the `telemachus/benchmarks` branch, not in `.telemachus/benchmark-results/`, and legacy two-sided **Benchmark Runs** are dropped ([ADR 0019](0019-benchmark-cases-are-frozen-reference-runs.md)). Identity by content hash and **Comparisons** made later are unchanged.
