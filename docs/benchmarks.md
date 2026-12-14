# Benchmarks

A Benchmark is a folder under `.telemachus/benchmarks/`, committed with the Workspace:

```
.telemachus/benchmarks/parser/
  benchmark.yaml        name and Run Inputs
  cases/quoting.yaml    one Benchmark Case
  cases/quoting/...     its hidden files
```

`benchmark.yaml` declares Run Inputs the way a Workflow does:

```yaml
name: Parser fixes
inputs:
  - { name: issue, type: string }
allowedHosts: [registry.npmjs.org] # none by default
allowedEnv: [NPM_TOKEN] # none by default
timeLimitMinutes: 60 # the default
```

The last three say what [Trial Confinement](#trial-confinement) lets a Trial reach, and for how long it may run.

A Benchmark Case names the commit it starts from, its Run Inputs and its Grader:

```yaml
commit: 4f2a91c0d7e6b5a4938271605f4e3d2c1b0a9f8e # a commit id, not a branch or HEAD
inputs:
  issue: Quoted fields lose their commas.
grader:
  type: command
  setup: npm ci # optional
  run: npx vitest run hidden
  timeoutSeconds: 600 # the default, for setup and run together
```

Instead of a command, a Grader can check a field of the Output. It reads the field from the Step the Trial ended on, and grades 1 or 0:

```yaml
grader:
  type: output-field
  field: verdict
  equals: approve # or, for a text field: pattern: "^Approved"
```

Give `equals` or `pattern`, one of the two. A choice, yes/no (`yes` or `no`) or number field matches by exact value, and a text field by exact value or by a JavaScript regular expression found anywhere in it (anchor it with `^` and `$` to match the whole text). A list can't be compared. A field the Output left out is a grade of 0.

A command Grader's Case may also give a `reference`, a known solution: `{ commit: <id> }`, or `{ patch: <text> }` to apply to the Case commit.

## Making them in Telemachus

In Benchmark mode you create a Benchmark (its name and Run Inputs), and add, change and delete its Benchmark Cases. **Make a Benchmark Case from this Run**, in the Run view, adds a Case with the commit the Run started from and its Run Inputs, which must be the ones the Benchmark declares. The Case has no `grader` until you give it one, and a Benchmark Run is refused until then. Uncommitted changes to the Workspace were not part of that Run, so they are not part of the Case.

Telemachus writes the files above and never commits them. What you give as a commit, such as `HEAD` or a branch, is written as its full id. Saving rewrites the file, so comments in it are lost. Hidden files are not uploaded: put them in `cases/<case>/` yourself. Deleting a Case deletes them too.

## A Benchmark Run

A Benchmark Run compares a baseline and a candidate Workflow Version, of the same Workflow or of two different ones. It runs each K times on every Case (the Trials), in random order, each next to the other side's Trial of the same Case. These are fixed once it starts:

| Setting        | Default  | Range                                |
| -------------- | -------- | ------------------------------------ |
| K              | 5        | 1 or more                            |
| Margin         | 5 points | 0 to 100; the smallest gain worth it |
| Trials at once | 2        | 1 to 8                               |
| Guardrails     | none     | 0 or more, see [below](#guardrails)  |
| Budget         | none     | above 0 USD                          |
| Run unconfined | no       | see [below](#trial-confinement)      |

In the engine and the record the margin is on the grades' scale, so 5 points is `0.05`.

**Committed.** A side is refused while its Workflow has uncommitted changes, so that a verdict is about the Workflow as you have it and can be returned to: its Workflow file, any file in the folder of a skill its Steps declare, or a Model Profile they name. Commit them, then start. (An older Workflow Version can still be picked as a side once the Workflow is committed.)

**Compatibility.** Nothing is run unless both sides can be given the same problem and graded on it. Each Workflow, as its Workflow Version has it, must be runnable, declare every Run Input of the Benchmark with the same type, and require no Run Input that a Case does not give. For an `output-field` Grader, every Step the Workflow can end on (one with no Transition leaving it) must declare the field, with a type and options that can give the expected value. Every mismatch is listed.

**Grader check.** Before any Trial, each Grader is run on the untouched Case commit and must fail (a grade below 1), and on the reference, if there is one, and must pass (a grade of 1). A setup that fails, a timeout, or a command the shell can't run (exit code 126 or 127, with no printed score) is not a fail: the Grader never judged the commit. A Case that fails this blocks the start. A Case without a reference only warns. The check spends no tokens, but it does run your Grader commands. It can also be run on its own (_Check Graders_), which also lists, for the sides picked, everything under _Committed_ and _Compatibility_ above that would refuse the start.

An `output-field` Grader is not tried: neither the untouched commit nor a reference has an Output to read, so it fails on the one by its nature and could never pass on the other. A reference on such a Case is not used, and the Case is not reported as lacking one.

## Stopping, budget and limits

**Stop** and an exceeded budget do the same: no more Trials start, running ones finish (with their infrastructure retry, if they need one), and the verdict covers the completed Trials. Trials that were left out are _not run_, and the report says why.

**Budget.** It is compared, after each Run of a Trial ends, with everything the Trials have spent, retried and interrupted Runs included: money, plus the API-equivalent estimate a `claude-code` Step reports. Running Trials still finish, so the total can end above the budget. It is refused at the start when what a Step spends can't be counted in USD: a `copilot` Step (AI credits), or an API Provider's Step whose model has no price. The `telemachus` command gives no prices, so today only Workflows that run wholly on `claude-code` take a budget; a program that opens the engine can pass `pricing`.

**Subscription limits.** When a Trial hits one, the whole Benchmark Run pauses: no Trial starts until the reset time. Then the interrupted Trial is run again, as an infrastructure retry that never counts against it. When the Provider gives no reset time (Copilot never does), Telemachus tries again after 15 minutes, then 30, then every hour, until a Trial gets through or you press **Stop**. A pause lasts only as long as Telemachus runs: close it, and the Benchmark Run is failed when it is next opened.

## Grading

When a Trial succeeds, a command Grader has the Case's hidden files copied into its Trial repository (`cases/quoting/hidden/x.test.ts` becomes `hidden/x.test.ts`), and its `setup` and `run` are run there with a POSIX shell. Exit code 0 is a grade of 1 and any other a grade of 0. A last line of standard output of the form `{"score": 0.5}`, from 0 to 1, overrides the exit code. A failed setup or a timeout is a grade of 0.

A Trial that does not succeed:

- A Step that ran out of attempts, or a Run that failed by the Workflow's doing (all its Turns used, the context window outgrown, a loop that never ended), is a grade of 0.
- Any other failure, such as an error from the Provider or an MCP server that would not start, is taken to be the infrastructure's. The Trial is run once more, and if that fails too it gets no grade.
- A Trial stopped by a subscription limit is run again (above).
- A Trial that runs over the Benchmark's `timeLimitMinutes` is cancelled and graded 0. The limit is for one Run of the Trial, not for the time spent paused.
- A Trial that is cancelled gets no grade.

The grade follows the Run alone. The diff is taken with a git directory that Telemachus keeps for itself, out of the Trial's reach, so a Trial that damaged or removed its `.git` still has one. When it can't be taken (a file git can't read, say), the Trial is graded as above, without its diff.

## The verdict

Each Case's grades are averaged per side, and the verdict rests on the paired differences between the sides, Case by Case, with a 95% interval (Student's t). The formulas are in the [research note](research/workflow-benchmarking.md#22-the-statistics).

| Verdict                       | When                                         |
| ----------------------------- | -------------------------------------------- |
| Better                        | the interval is wholly above the margin      |
| Better, but not by the margin | it is above 0, not above the margin          |
| Worse                         | it is wholly below 0                         |
| No meaningful difference      | it lies within the margin either side of 0   |
| Can't tell                    | otherwise, or with fewer than 2 graded Cases |

When every grade is a pass or a fail, the report also gives **pass^k** (how often k Trials of a Case all pass) and **pass@k** (how often at least one does), averaged over the Cases. k is 3, or the fewest graded Trials a compared Case has on a side, if that is fewer.

A Case that every graded Trial of both sides fails is marked suspect: check the Case before blaming the Workflow. A small Benchmark detects only large effects (10 to 30 Cases: about 15 to 20 points); the form states the figure before you start.

## Guardrails

The report sets cost, Turns, duration and Visits per Run beside each other, each with the paired difference of the per-Case means and its 95% interval. Every graded Trial counts, the failed ones too; a Trial with no grade does not, and nor does a Run that a retry replaced, after an infrastructure failure or a subscription limit.

Money charged, a subscription's estimate and Copilot AI credits are kept apart. Sides billed in different units are not set against each other. If a Step of any Trial called a model and no cost was counted, because Telemachus has no price for it, no cost is given at all. The command-line `telemachus` sets no prices, so the API Providers (`anthropic`, `openai`, `azure-openai`, `ollama`) have no cost figure.

You may put a limit on each: the most, in percent, the candidate's mean may be above the baseline's (`guardrails` in the engine and record, as shares: `{ turns: 0.2 }`). A limit does not change the verdict's statistics. A better candidate that breaks one is reported as both, such as _Better, but over the Turns guardrail_.

## Before you start

The form states the number of Trials, the smallest effect they can likely detect, and a cost estimate: the mean cost of past Runs of each Workflow Version (those Performance counts: succeeded, not Draft Runs, not Trials) times its Trials. A Version with no past Run, or no known price, has no estimate. Graders' own costs are not included.

## What a Trial sees

A Trial repository holds one commit: the Case commit's tree, with the Workflow Version's Workflow file, declared skills and Model Profiles laid over it, and without the Benchmarks and Run records. `AGENTS.md` and the MCP configuration are the Case commit's. It has no dependencies installed beyond what is committed. See [ADR 0015](adr/0015-trials-run-in-sealed-history-free-repositories.md).

The Trial's own commits are not kept: after its diff is taken, the `.git` of a Trial repository is replaced by Telemachus's, so that a kept repository runs nothing the Trial configured. Its changes show as staged.

## Trial Confinement

Every shell command of a Trial runs in the operating system's sandbox ([ADR 0017](adr/0017-trial-confinement-by-the-operating-system.md)): `sandbox-exec` on macOS, `bubblewrap` on Linux. It holds the command, and everything it starts, to:

- **Files.** Its Trial repository and a `HOME` and temporary folder of the Trial's own, to read and write; the system's executables and libraries, and the Node that runs Telemachus, to read. Not the rest of the Workspace, other Trials, Run records or your home folder. So a toolchain installed under your home folder (rustup, pyenv) is not there.
- **Network.** The hosts in `allowedHosts`, each a name or address, optionally `:port`. No sandbox can filter by host name, so Telemachus runs a filtering proxy and the sandbox reaches nothing else: **only programs that use `HTTP_PROXY`/`HTTPS_PROXY` reach a listed host** (curl, npm, pip and most others do; `ssh` and raw sockets don't). There is no DNS inside. With no host listed there is no network at all.
- **Environment.** `PATH`, `HOME`, `LANG`, `TMPDIR` and the variables in `allowedEnv`, taken from the environment Telemachus was started in (not the Workspace's `.env`). The proxy variables are added when a host is listed.

The model's own process is never confined, so a Subscription Provider's login works, and the file tools were already held to the Trial repository.

**Before a start**, Telemachus runs the sandbox to see that it works. If it can't (Windows; Linux without `bubblewrap`), the start is refused. **Run unconfined** starts anyway: commands then see your whole machine and environment (less the variables that lead back to the Workspace), and the Benchmark Run is marked unconfined in its record, history and report. The time limit still applies.

**What it does not do yet, or at all:**

- **Stdio MCP servers and Graders are not confined.** A Grader runs what the Trial wrote (its tests, its build scripts) with your access. Read a Benchmark's Graders, and think about its Workflows, before running ones you did not write.
- On macOS a command can't listen on, or connect to, a port of this machine, so a test that starts a local server fails. On Linux the sandbox has a loopback of its own.
- On macOS a process that detaches itself can outlive its command and its Trial. It stays inside the sandbox.
- A tool that searches parent folders for its configuration may report "operation not permitted" on macOS.
- A tunnel to a listed host is not looked into: whatever that host forwards or serves can be reached through it.
- CPU, memory and disk are not limited.
- The Linux sandbox is not yet tried on a real machine.

Results are kept in `.telemachus/benchmark-runs/` and Trial repositories in `.telemachus/trials/`, both git-ignored. Each record keeps the report's validity notes: infrastructure errors, suspect Cases, Cases every Trial passed, and Cases without a reference.
