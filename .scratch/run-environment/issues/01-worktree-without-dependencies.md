# 01: A Run's worktree has no installed dependencies

**What to build:** A way for a Run's worktree to be ready for the Workspace's own checks. Git doesn't copy ignored files, so a worktree starts without `node_modules`. It lies inside the Workspace, so Node finds many packages in the folder above, which hides the problem: in Run `a977a5d3` most tests passed, and `guide-build.test.ts` failed until the PR Step ran `npm ci`.

Needs its own design session first. Open questions include:

- a setup command the Workspace declares, or only instructions to the Steps;
- once per Run, before the first Step, and whose time it counts as;
- what a failed setup does to the Run;
- Trials, which work in a Trial repository, confined (ADR 0017).

**Status:** future
