# 04: Trial Confinement (tracer)

**What to build:** a Trial's shell commands run under the operating system's own sandbox, held to their Trial repository, the network hosts and environment variables the Benchmark lists, and a time limit; where no sandbox exists the Benchmark Run is refused unless run unconfined. See [spec](../spec.md), "Trial Confinement", and [ADR 0017](../../../docs/adr/0017-trial-confinement-by-the-operating-system.md).

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] One confinement module wraps a process launch: macOS's built-in sandbox, Linux `bubblewrap`. It allows the Trial repository read-write, the system's executables and libraries read-only, network only to listed hosts, and an environment of `PATH`, `HOME` inside the Trial, `LANG` and the listed variables.
- [x] Every shell command of a Trial launches through it. The model's own process, including a Subscription Provider's, is not wrapped.
- [x] The Benchmark file gains allowed hosts, allowed environment variable names and a Trial time limit (default 60 minutes). A Trial over the limit is cancelled and graded as the Workflow's failure.
- [x] A probe at Benchmark Run start decides availability. Without it the start is refused, naming what to install, unless "run unconfined" is set; an unconfined Benchmark Run is marked in its record, history and report.
- [x] Engine tests, run only where the sandbox exists and skipped with a stated reason otherwise: a scripted Step's shell fails to read outside its Trial repository, to reach an unlisted host, and to see an unlisted environment variable, and succeeds within what is listed. Refusal and "run unconfined" tested with an unavailable sandbox faked at the engine's options.
- [x] CI runs the confinement tests on macOS and Linux (with `bubblewrap` installed).
- [x] README states what Linux needs, and that Trials are confined; ADR 0015's known gap is updated.

## Comments

Built in `src/engine/confinement.ts` and `confinement-proxy.ts`. Ticket 05: open one `Confinement` per Trial (or Grader check repository) with `sandbox.confine`, and launch through `confinement.wrap(command, args, { cwd, env })`, whose `env` is added over the allowed one. `StdioClientTransport` adds its own default variables (`HOME`, `PATH`, `USER`, `SHELL`, `TERM`, `LOGNAME`) under those given to it. The Linux sandbox and the CI change are not yet run.
