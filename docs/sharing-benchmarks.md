# Sharing Benchmarks

Benchmarks live on the branch `telemachus/benchmarks` of the Workspace's repository ([ADR 0019](adr/0019-benchmark-cases-are-frozen-reference-runs.md), [where they are kept](benchmarks.md#where-benchmarks-are-kept)). That branch is the only thing Telemachus ever fetches, pushes or merges. Your working copy, your index, `HEAD` and your own branches are never touched.

## What happens

- **Opening Benchmark mode fetches.** Telemachus fetches `refs/heads/telemachus/benchmarks` from the Workspace's remote, `origin` or else the first remote listed, into `refs/telemachus/shared/benchmarks`. No other ref is fetched, and no remote-tracking branch of yours is updated. A remote that can't be reached, or that has no copy yet, leaves the Benchmarks working on this machine; the line at the top says why.
- **The line at the top** names the branch and the remote, how many Benchmark Cases are not shared (not on the shared copy, or changed since), and how many came from teammates (on the shared copy, with no `refs/telemachus/cases/<id>/result` here, which only the machine that froze a Case has).
- **Share pushes.** Only when you click Share, Telemachus fetches again, combines, and pushes the branch to `refs/heads/telemachus/benchmarks` of the remote, never forced. If the remote refuses, say because a teammate shared in between, the line says so; open Benchmark mode again or click Share again.
- **Diverged copies are combined** with a merge commit on `telemachus/benchmarks`. Every file of both copies is kept. Each Case and each summary is a file of its own, named by its id, so only a Case changed on both sides conflicts. Then **Choose copies** opens a sheet with both copies of each; the Case, with its hidden files, comes whole from the copy you choose, and Share waits until you have. A file removed on one side and unchanged on the other is removed.

## What a teammate's Case needs

A Case is a commit and the Run Inputs it was given, so measuring it needs the commit.

- **Start commit not on this machine:** the Case is listed as Unavailable and a Measurement leaves it out. Fetch your own branches (`git fetch`) and it is measured.
- **Reference result not on this machine:** the Reference Run's last commit is kept only where the Case was frozen. The Case says "reference result not on this machine" and is measured all the same; the Reference Run's numbers are only a reference and are never part of a Verdict.

## Not done

Telemachus does not pull, merge or push anything of yours, and does not sign in for you: a remote that asks for a password or a passphrase it can't get without a prompt fails, and the line says so. Fix it with git as you do for your own pushes.
