# Trial Confinement by the operating system's own sandbox

[ADR 0015](0015-trials-run-in-sealed-history-free-repositories.md) seals a **Trial**'s git history but not the machine: a **Step**'s shell can follow a path out of its **Trial** repository to the hidden files, other **Trials** and Run records, and it inherits the network and the **Designer**'s environment, secrets included. A verdict from such a **Trial** can be quietly wrong, and a **Benchmark** copied from someone else runs their **Grader** commands with full access. So every process a **Trial** launches (shell commands, stdio MCP servers and its **Grader**) runs under **Trial Confinement**: the operating system's own sandbox, the built-in one on macOS and `bubblewrap` on Linux. It allows the **Trial** repository (and the **Grader**'s hidden files), the system's executables and libraries, only the network hosts and environment variables the **Benchmark** names, and a time limit. This is possible with a per-process wrapper because Telemachus runs every tool itself; the model's own process, including a Subscription Provider's, is never wrapped ([ADR 0006](0006-subscription-providers-run-only-the-model.md)).

Neither sandbox can filter the network by host name (`sandbox-exec` takes only `*` or `localhost`; `bubblewrap` only cuts the network). So Telemachus runs a filtering HTTP proxy of its own, outside the sandbox: a confined process can reach nothing but that proxy, `HTTP_PROXY` and `HTTPS_PROXY` point at it, and it passes on only what is asked of a listed host. On macOS the profile allows its port on `localhost`. On Linux `bubblewrap` gives the process a network of its own, and a small forwarder inside, run by Node, reaches the proxy through a mounted unix socket. With no host listed there is no proxy and no network.

## Considered Options

- **A container per Trial (Docker or Podman)**: stronger and the same on every platform, but a heavy new requirement for a local npm tool, and it would have to hold the model's process too, or reach back out to it, which breaks a Subscription Provider's login.
- **Confining in Telemachus's own code** (checking paths and stripping the environment before each tool call): already done for file tools, but a shell command can do anything once started, so it cannot hold a shell.
- **No confinement, with a validity note**: what PR #43 shipped; it leaves every verdict open to a leak the report can't detect.

## Consequences

- Where no sandbox is available (Windows, or Linux without `bubblewrap`), a **Benchmark Run** is refused unless the **Designer** chooses to run unconfined, and an unconfined **Benchmark Run** is marked so in its record, history and report.
- Only programs that use a proxy reach a listed host, and nothing resolves names inside the sandbox.
- What a **Trial**'s configuration names is untrusted, the launch included: its command is never taken for an option of the sandbox's program, and the variables that steer `bubblewrap`'s own loader reach only the confined process. What Telemachus does on a **Trial**'s behalf outside the sandbox (filling `${NAME}` into an MCP configuration, asking a remote MCP server) is held to the same variables and hosts.
- The macOS profile denies `process-info` and names each `sysctl` it allows. `deny default` leaves the first open, and an unfiltered `sysctl-read` brings it back: either lets a process read the environment of Telemachus, API keys included.
- A **Trial** has no network by default. A **Benchmark** whose **Trials** need a package registry must list it, and a **Trial** whose install step needs an unlisted host fails as the **Workflow**'s failure would.
- macOS's built-in sandbox is deprecated as a public interface though still present and used by other tools. If Apple removes it, macOS falls back to the refusal above until a replacement is chosen.
- Whatever Telemachus itself does with what a **Trial** left (its git, its file reads) happens outside the sandbox, and must not execute or follow it.
- Ordinary **Runs** are not confined. That stays the known gap ADR 0015 names.
