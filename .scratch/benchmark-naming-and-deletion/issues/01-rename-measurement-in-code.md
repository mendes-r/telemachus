# 01: Rename Benchmark Run to Measurement in the code and API

**What to build:** Every engine and UI identifier, module name, live-data hook, live event stream and HTTP route that says "benchmark run" says **Measurement** instead. The HTTP resource becomes `measurements`, and the old `benchmark-runs` routes are removed. What is already stored keeps its name: the summary folder and file naming on the Benchmarks branch, and every JSON key on disk or on the branch. That way existing records load and copies made by an older Telemachus still combine. A short comment at the storage boundary says the stored name predates the rename. Nothing the Designer reads changes in this ticket.

See the spec: `.scratch/benchmark-naming-and-deletion/spec.md`.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] No identifier, module or route in the source or tests still says "benchmark run" (apart from stored names and the comment explaining them)
- [ ] The `measurements` routes answer as the `benchmark-runs` routes did, and the old routes return 404 (HTTP app test)
- [ ] A Measurement summary stored under the old name on the Benchmarks branch is still listed and can be compared (HTTP app test over a fixture Workspace)
- [ ] Existing tests are renamed with the code, and their assertions are otherwise unchanged
- [ ] `npm run check` and `npm run test:e2e` pass
