# Trial Confinement by the operating system's own sandbox

[ADR 0015](0015-trials-run-in-sealed-history-free-repositories.md) seals a **Trial**'s git history but not the machine: a **Step**'s shell can follow a path out of its **Trial** repository to the hidden files, other **Trials** and Run records, and it inherits the network and the **Designer**'s environment, secrets included. A verdict from such a **Trial** can be quietly wrong, and a **Benchmark** copied from someone else runs their **Grader** commands with full access. So every process a **Trial** launches (shell commands, stdio MCP servers and its **Grader**) runs under **Trial Confinement**: the operating system's own sandbox, the built-in one on macOS and `bubblewrap` on Linux. It allows the **Trial** repository (and the **Grader**'s hidden files), the system's executables and libraries, only the network hosts and environment variables the **Benchmark** names, and a time limit. This is possible with a per-process wrapper because Telemachus runs every tool itself; the model's own process, including a Subscription Provider's, is never wrapped ([ADR 0006](0006-subscription-providers-run-only-the-model.md)).

## Considered Options

- **A container per Trial (Docker or Podman)**: stronger and the same on every platform, but a heavy new requirement for a local npm tool, and it would have to hold the model's process too, or reach back out to it, which breaks a Subscription Provider's login.
- **Confining in Telemachus's own code** (checking paths and stripping the environment before each tool call): already done for file tools, but a shell command can do anything once started, so it cannot hold a shell.
- **No confinement, with a validity note**: what PR #43 shipped; it leaves every verdict open to a leak the report can't detect.

## Consequences

- Where no sandbox is available (Windows, or Linux without `bubblewrap`), a **Benchmark Run** is refused unless the **Designer** chooses to run unconfined, and an unconfined **Benchmark Run** is marked so in its record, history and report.
- A **Trial** has no network by default. A **Benchmark** whose **Trials** need a package registry must list it, and a **Trial** whose install step needs an unlisted host fails as the **Workflow**'s failure would.
- macOS's built-in sandbox is deprecated as a public interface though still present and used by other tools. If Apple removes it, macOS falls back to the refusal above until a replacement is chosen.
- Ordinary **Runs** are not confined. That stays the known gap ADR 0015 names.
