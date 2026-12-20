# Benchmark Cases are frozen Reference Runs, kept on Telemachus's own branch

_What this ADR calls a Measurement was called a Benchmark Run when it was written._

A **Workflow** is worth measuring on the work it is really given, in the **Workspace** it is really given it in. Hand-written **Benchmark Cases** were invented problems. So a **Benchmark Case** is now made only by freezing a **Reference Run**: a **Run** the **Designer** flags before it starts, writing the criteria its **Grader** will apply. When it finishes, the **Grader** grades it, the **Designer** gives a **Calibration Label** and then freezes it or discards it. The case is the commit the **Run** started from and the **Run Inputs** it was given; later **Setups** of the same **Workflow** are measured on that same state of the repository and that same task. Each **Workflow** has at most one **Benchmark**, which grows by one case per freeze. The **Reference Run**'s own measurements and grade are kept as a reference, and are never the baseline of a **Comparison**: a **Verdict** compares repeated **Trials** of both **Setups**.

No model may be able to tell that it is being benchmarked. So, besides the **Trial repository** of [ADR 0020](0020-trials-see-history-up-to-the-case-commit.md), a **Trial** has a **Simulated Operator**: a **Model Profile** named in the **Benchmark** that answers its **Operator Questions** with the **Reference Run**'s questions and **Answers** as its brief. Its **Guards** are approved automatically, which no **Step** can see.

**Benchmarks** live on an orphan branch of their own, `telemachus/benchmarks`, never on the **Designer**'s branches: one folder per **Workflow** with its settings (time limit, network hosts, **Judge Panel**, **Margin** default, **Simulated Operator**), one file per case and the **Measurement** summaries. Had they been committed beside the code, every **Trial** of a later case would find the earlier cases' criteria, **Grader** files and results in its history, and a folder named `benchmarks` with them. Telemachus writes to that branch with git's plumbing, so the working copy is never checked out or touched.

## Storage

Space is kept small by letting git hold what it already holds:

- A case is one small file: its start commit, **Run Inputs**, criteria, the **Reference Run**'s grade and the **Grader**'s reasoning, the **Calibration Label**, the **Reference Run**'s measurements and its **Operator Questions** and **Answers**. The repository states are refs, never copies: `refs/telemachus/cases/<id>/start` and `refs/telemachus/cases/<id>/result`, the last commit of the **Reference Run**. The first also keeps the start commit from being lost to a rebase or a garbage collection.
- A **Setup** read from a commit is stored as that commit's id. One read from the working copy is written into git as a tree under `refs/telemachus/setups/<hash>`, so a skill unchanged between **Measurements** is stored once. This replaces the copy of the files that [ADR 0018](0018-benchmark-runs-measure-a-setup-by-content-hash.md) kept with each **Measurement**.
- A **Trial** keeps its measurements, grade, the **Grader**'s reasoning and its diff, compressed. Its Run record and **Trial repository** are deleted once it is graded, unless the **Designer** asked to keep them when the **Measurement** started.

These refs are local; only `telemachus/benchmarks` is ever shared.

## Sharing

Telemachus fetches `telemachus/benchmarks` from the **Workspace**'s remote when **Benchmark mode** opens, and shows what is not yet shared and what came from teammates. It pushes that branch, and nothing else, only when the **Designer** clicks Share. When two copies of it have diverged it combines them with a merge commit on that branch: each case and each summary is a file of its own, named by its id, so only a case edited on both sides conflicts, and the **Designer** picks one side. These are the only push and the only merge Telemachus ever makes, and both are on its own branch; the **Designer**'s branches are never merged or pushed.

## Considered Options

- **Hand-written Benchmark Cases, from a commit or from Starting Files** (what PRs #43 to #50 shipped): portable between **Workspaces**, but invented problems, and every case had to be written by hand. Dropped with no migration, along with the legacy two-sided **Measurements** of ADR 0018.
- **Freezing any finished Run after the fact**: either every **Run** has to be graded in case it is frozen, or the criteria are written after the result is seen, which bends them to it.
- **The Reference Run's own numbers as the baseline**: one sample, while cost, **Turns** and duration vary widely between identical **Runs**, so the **Verdict** would be noise.
- **Replaying the Reference Run's Answers, or giving none**: another **Setup** rarely asks the same question in the same words, and an unanswered question is itself a sign of a benchmark.
- **Harbor** (a Docker container per task, with the tests copied in after the agent): it hides the tests, not the fact of the test, which is what was wanted; it adds Docker and Python as requirements; and a **Trial** in a container image is not the **Workspace**'s real environment. [ADR 0017](0017-trial-confinement-by-the-operating-system.md) had already turned down containers.
- **Benchmarks committed on the Designer's branches**: familiar and shared with the code, but in the history of later **Trials**. Stripping them out of each **Trial**'s history would rewrite every commit since the first that touched them, keep a second copy of the history on disk, and still leave the commit messages that name them.
- **Benchmarks kept local only**: no leak and no new branch, but nothing to share with the team.

## Consequences

- A **Benchmark** belongs to its **Workspace** and cannot be copied into another.
- A teammate who fetched the branch can measure every case whose start commit they have, but sees the **Reference Run**'s result only where its ref exists, on the machine that froze it.
- A case whose **Run Inputs** no longer fit the **Setup** being measured is listed as excluded from that **Measurement**. A **Benchmark** follows its **Workflow** through a rename; deleting the **Workflow** asks whether to keep it.
- Only **Reference Runs** are ever graded; no ordinary **Run** is judged.
- A **Benchmark** is not in the working tree nor in pull requests. **Benchmark mode** says where it is kept, and the README and `docs/` explain the branch.
