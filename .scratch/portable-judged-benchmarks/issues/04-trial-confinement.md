# 04: Trial Confinement (tracer)

**What to build:** a Trial's shell commands run under the operating system's own sandbox, held to their Trial repository, the network hosts and environment variables the Benchmark lists, and a time limit; where no sandbox exists the Benchmark Run is refused unless run unconfined. See [spec](../spec.md), "Trial Confinement", and [ADR 0017](../../../docs/adr/0017-trial-confinement-by-the-operating-system.md).

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] One confinement module wraps a process launch: macOS's built-in sandbox, Linux `bubblewrap`. It allows the Trial repository read-write, the system's executables and libraries read-only, network only to listed hosts, and an environment of `PATH`, `HOME` inside the Trial, `LANG` and the listed variables.
- [ ] Every shell command of a Trial launches through it. The model's own process, including a Subscription Provider's, is not wrapped.
- [ ] The Benchmark file gains allowed hosts, allowed environment variable names and a Trial time limit (default 60 minutes). A Trial over the limit is cancelled and graded as the Workflow's failure.
- [ ] A probe at Benchmark Run start decides availability. Without it the start is refused, naming what to install, unless "run unconfined" is set; an unconfined Benchmark Run is marked in its record, history and report.
- [ ] Engine tests, run only where the sandbox exists and skipped with a stated reason otherwise: a scripted Step's shell fails to read outside its Trial repository, to reach an unlisted host, and to see an unlisted environment variable, and succeeds within what is listed. Refusal and "run unconfined" tested with an unavailable sandbox faked at the engine's options.
- [ ] CI runs the confinement tests on macOS and Linux (with `bubblewrap` installed).
- [ ] README states what Linux needs, and that Trials are confined; ADR 0015's known gap is updated.
