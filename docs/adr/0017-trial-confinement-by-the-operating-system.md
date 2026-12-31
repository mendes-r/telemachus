# Trial Confinement by the operating system's own sandbox

[ADR 0020](0020-trials-see-history-up-to-the-case-commit.md) limits a **Trial**'s git history but not the machine: a **Step**'s shell can follow a path out of its **Trial** repository to the hidden files, other **Trials** and Run records, and it inherits the network and the **Designer**'s environment, secrets included. A verdict from such a **Trial** can be quietly wrong, and a **Benchmark** copied from someone else runs their **Grader** commands with full access. So every process a **Trial** launches (shell commands, stdio MCP servers and its **Grader**) runs under **Trial Confinement**: the operating system's own sandbox, the built-in one on macOS and `bubblewrap` on Linux. It allows the **Trial** repository (and the **Grader**'s hidden files), the system's executables and libraries, only the network hosts and environment variables the **Benchmark** names, and a time limit. This is possible with a per-process wrapper because Telemachus runs every tool itself; the model's own process, including a Subscription Provider's, is never wrapped ([ADR 0006](0006-subscription-providers-run-only-the-model.md)).

Neither sandbox can filter the network by host name (`sandbox-exec` takes only `*` or `localhost`; `bubblewrap` only cuts the network). So Telemachus runs a filtering HTTP proxy of its own, outside the sandbox: a confined process can reach nothing but that proxy, `HTTP_PROXY` and `HTTPS_PROXY` point at it, and it passes on only what is asked of a listed host. On macOS the profile allows its port on `localhost`. On Linux `bubblewrap` gives the process a network of its own, and a small forwarder inside, run by Node, reaches the proxy through a mounted unix socket. With no host listed there is no proxy and no network.

## Parallel Paths

Each **Parallel Path** of a **Trial** that could change files ([ADR 0025](0025-a-parallel-path-works-in-its-own-worktree.md)) works in a separate clone of the **Trial repository**, under a **Trial Confinement** of its own that allows that clone and nothing of the **Trial repository** or another path. And every git command and file copy that makes the clones and brings them together runs inside the confinement of the folder it works in; Telemachus reads only what it prints. One such process may, for its own duration, also read the folder it takes from: the **Trial repository** when a clone is made, a path's clone when its commit is fetched. None may write to two.

So nothing has to be known to be harmless. Whatever a **Trial** put in git's configuration, hooks, attributes, filter and merge drivers or nested repositories runs, if at all, where its shell could have run it, and a link swapped while files are copied leads nowhere the **Trial** couldn't go. It also keeps the steps those of an ordinary **Run**: the same commits, conflict labels and messages, and the same `git log`.

- **A linked worktree per path**, as in an ordinary **Run**: each path would need to write to one shared `.git`, and could change the others' branches, index and configuration.
- **Telemachus's own git directory, outside the sandbox**, as for the diff: it must first remove every nested `.git` and ignore the **Trial**'s own, which is right once the **Run** has ended and would be damage in the middle of one. Its commits would have to be written into the **Trial**'s `.git` for the **Joining Step** to see. And while MCP servers still run, copying from outside could follow a link swapped under it.
- **Merging from outside with every driver and hook named and switched off**: git has no switch for attributes read from the tree, and the list would have to be kept complete.

What follows from it:

- The clones cost what a **Trial repository** does, once per path: a copy of the git directory and of what git ignores, shared on disk only where the file system clones files.
- A path's `HOME` and temporary folder are copies of the **Trial**'s, as an ordinary **Run**'s paths would find there what an earlier **Step** left. Like ignored files, they are not brought back.
- git failing on a repository the **Trial** damaged fails its **Run**, as the **Workflow**'s doing. Files that can't be copied are an infrastructure failure.
- The clones never outlive the **Run**, not even with Trial detail kept: their `.git` is the **Trial**'s, and nobody should run git in one. They are found by name, so those left by a crash are removed at the next start.
- The MCP configuration of the paths is read before the first **Step** runs, since a **Step** could make it a link to a file of the **Designer**'s.
- In an unconfined **Measurement** the same is done without the sandbox, and git there runs what the **Trial** configured, as its shell could.

## Considered Options

- **A container per Trial (Docker or Podman)**: stronger and the same on every platform, but a heavy new requirement for a local npm tool, and it would have to hold the model's process too, or reach back out to it, which breaks a Subscription Provider's login.
- **Confining in Telemachus's own code** (checking paths and stripping the environment before each tool call): already done for file tools, but a shell command can do anything once started, so it cannot hold a shell.
- **No confinement, with a validity note**: what PR #43 shipped; it leaves every verdict open to a leak the report can't detect.

## Consequences

- Where no sandbox is available (Windows, or Linux without `bubblewrap`), a **Measurement** is refused unless the **Designer** chooses to run unconfined, and an unconfined **Measurement** is marked so in its record, history and report.
- Only programs that use a proxy reach a listed host, and nothing resolves names inside the sandbox.
- What a **Trial**'s configuration names is untrusted, the launch included: its command is never taken for an option of the sandbox's program, and the variables that steer `bubblewrap`'s own loader reach only the confined process. What Telemachus does on a **Trial**'s behalf outside the sandbox (filling `${NAME}` into an MCP configuration, asking a remote MCP server) is held to the same variables and hosts.
- The macOS profile denies `process-info` and names each `sysctl` it allows. `deny default` leaves the first open, and an unfiltered `sysctl-read` brings it back: either lets a process read the environment of Telemachus, API keys included.
- A **Trial** has no network by default. A **Benchmark** whose **Trials** need a package registry must list it, and a **Trial** whose install step needs an unlisted host fails as the **Workflow**'s failure would.
- macOS's built-in sandbox is deprecated as a public interface though still present and used by other tools. If Apple removes it, macOS falls back to the refusal above until a replacement is chosen.
- Whatever Telemachus itself does with what a **Trial** left (its git, its file reads) happens outside the sandbox, and must not execute or follow it. So before its git stages a **Trial repository** it removes every `.git` in it, at any depth, and reads no configuration of the machine's; and a submodule of the **Case** commit is only an empty folder there, never an entry git looks inside.
- macOS has no process namespace: a process that detaches itself escapes the group kill and keeps its sandbox, which names paths. So once a **Trial**'s Run has ended, Telemachus renames the **Trial repository** and copies it to a new path as new files (what was held open holds nothing of the copy), then reads and grades that. The old path becomes a link to it, which the **Grader** may follow, so absolute paths left in the tree keep working. The cost is a copy of the tree per **Trial** (a clone where the file system has one). On Linux `bubblewrap`'s process namespace should end such a process anyway; the move is made there too, rather than resting on that.
- Ordinary **Runs** are not confined. That stays the known gap ADR 0020 names.
