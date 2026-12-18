# 06: Share with the team

**What to build:** When **Benchmark mode** opens, Telemachus fetches `telemachus/benchmarks` from the **Workspace**'s remote. A status line at the top says where the **Benchmark** is kept, how many cases are not shared and how many came from teammates, with a Share button that pushes that branch and nothing else. Diverged copies are combined with a merge commit on that branch; a case changed on both sides opens a sheet to pick a side. A case whose `result` ref is missing shows "reference result not on this machine" and can still be measured; one whose start commit is missing is listed as unavailable. These are the only push and merge Telemachus makes (AGENTS.md, ADR 0019).

**Blocked by:** 04

**Status:** ready-for-agent

- [ ] Opening **Benchmark mode** fetches the branch; no other ref is fetched or changed
- [ ] The status line shows the branch, cases not shared and cases from teammates, and links to the docs page on the branch
- [ ] Share pushes only `telemachus/benchmarks`, only on click
- [ ] Two diverged copies combine into one merge commit holding every file of both; a same-case conflict is resolved by the **Designer**'s pick
- [ ] Missing reference result and missing start commit are shown as described, never as errors
- [ ] Engine tests against a bare repository as the remote; server, UI and e2e tests
- [ ] README section and a `docs/` page on the branch; `guide-know-how.md` updated; `npm run check` and `npm run test:e2e` pass
