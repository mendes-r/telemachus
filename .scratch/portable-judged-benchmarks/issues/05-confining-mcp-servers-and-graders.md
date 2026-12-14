# 05: Confining MCP servers and Graders

**What to build:** a Trial's stdio MCP servers and its Grader run under the same Trial Confinement, and the Designer sets the Benchmark's hosts, environment and time limit in Benchmark mode. See [spec](../spec.md), stories 33–37.

**Blocked by:** 04

**Status:** ready-for-agent

- [ ] Stdio MCP servers of a Trial launch through the confinement module, with the Benchmark's hosts and environment.
- [ ] Grader setup and run commands launch through it, allowed the Trial repository and their hidden-files copy, and nothing else of the Workspace; the Grader check before the start is confined the same way.
- [ ] Benchmark mode edits the Benchmark's allowed hosts, environment variable names and Trial time limit.
- [ ] Engine tests, platform-gated as in 04: a Grader that tries to read outside the Trial or reach an unlisted host fails; an MCP server confined likewise. A UI unit test of the settings form.
