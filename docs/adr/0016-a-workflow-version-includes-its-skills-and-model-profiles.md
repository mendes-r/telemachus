# A Workflow Version includes its skills and Model Profiles

A **Run**'s Workflow Version was the last commit that touched the Workflow file alone. But a **Run** is a **Draft Run** whenever a declared skill or a named **Model Profile** has uncommitted changes, so those files are clearly part of what the **Run** used. Committing a change to a skill without touching the Workflow file therefore left the Workflow Version unchanged. Performance then averaged **Runs** from before and after the change together, and a **Benchmark Run** could not compare them. We decided a **Workflow Version** is the newest commit that touched any of: the Workflow file, the skills its **Steps** declare, and the Model Profiles file, when a **Model Profile** its **Steps** name changed there. Committing a change to any of them makes a new **Workflow Version**.

A skill counts with its whole folder, scripts and reference files included, not only its `SKILL.md`: a **Step** can read those from its worktree, and a **Trial** is given the whole folder of the **Workflow Version** ([ADR 0020](0020-trials-see-history-up-to-the-case-commit.md)), so two versions that differ only there are different setups. Draft detection for an ordinary **Run** still looks at `SKILL.md` alone, the only file of a skill a **Run** reads from the working copy: its worktree holds the rest as committed. A **Benchmark Run** is stricter, and refuses a side with any uncommitted file in a declared skill's folder, because no **Trial** would get it.

## Consequences

- **Runs** recorded before this change keep their old Workflow Version. Performance figures for a Workflow can split at the commit that adopts this rule.
- Repointing a **Model Profile** that a Workflow uses, and committing that, now makes a new **Workflow Version** of that Workflow. Performance already kept such **Runs** apart by the models they resolved to.
- A **Benchmark Run** measures any **Setup**, committed or not ([ADR 0018](0018-benchmark-runs-measure-a-setup-by-content-hash.md)); a committed one is a **Workflow Version**.
