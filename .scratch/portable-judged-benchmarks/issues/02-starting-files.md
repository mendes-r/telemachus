# 02: Starting Files (tracer)

**What to build:** a Benchmark Case can start from Starting Files kept in its Benchmark instead of a Workspace commit, so a Benchmark folder copied into another Workspace runs there unchanged. See [spec](../spec.md), "Portable Benchmarks", and [ADR 0015](../../../docs/adr/0015-trials-run-in-sealed-history-free-repositories.md).

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] A Case declares either a commit or Starting Files, never both; Starting Files live in the Case's folder apart from its hidden files. A Case that declares both or neither is refused with the reason.
- [ ] The Trial repository is built from the Starting Files' tree as from a commit's: the Workflow Version laid over it, `.telemachus/benchmarks/` and `.telemachus/runs/` removed, `AGENTS.md` and MCP configuration taken only from the Starting Files.
- [ ] A Case with Starting Files takes a reference only as a patch kept in the Benchmark; the Grader check fails on the untouched Starting Files and passes on the patched ones.
- [ ] Hidden files, diffs and grading work the same for both kinds of Case; commit-based Cases are unchanged.
- [ ] The Benchmark Run record and report say which Cases started from Starting Files.
- [ ] Engine tests: a Case with Starting Files graded end to end; `AGENTS.md` from the Starting Files reaches the Step; patch reference and Grader check; a Benchmark folder copied into a second fixture Workspace (with unrelated history) and run there.
- [ ] README and the Benchmark docs say how to make a portable Benchmark.
