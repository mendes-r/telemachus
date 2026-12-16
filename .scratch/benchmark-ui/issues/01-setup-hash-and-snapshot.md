# 01: Setup hash and stored snapshot

**What to build:** Identify a Workflow's **Setup** by a content hash of its Workflow file, declared skill folders and named **Model Profiles** as the working copy has them, and keep a snapshot of those files with each **Benchmark Run**. The **Trial repository** overlay is taken from the snapshot, not from a commit, and no longer refuses uncommitted files. Also hash each **Benchmark Case** and its **Grader**.

**Acceptance criteria:**
- [x] Two starts with identical files have the same hash; any change to a declared file changes it
- [x] Edits made while a **Benchmark Run** is running do not reach its **Trials**
- [x] A stored snapshot can be opened to see what was measured
- [x] A **Setup** that matches a commit is marked as a **Workflow Version**

**Blocked by:** none

**Status:** resolved
