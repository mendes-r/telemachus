# Benchmarking a Workflow under non-determinism

Research note, December 2026. The question: how can a Designer get repeatable proof that a change to a Workflow helped, when every Step runs on a model that does not give the same answer twice? What do current evaluation practices say, and what would a benchmark for a Workflow look like in Telemachus?

Labels used below:

- **Fact** means established in the cited source.
- **Recommendation** means this note's proposal for Telemachus.
- **Unverified** means a claim I could not check against a primary source.

Citations like [3] refer to [Sources](#sources).

## Short answer

1. A single Run proves nothing. For identical agent setups on SWE-bench Verified, a single run's pass@1 varies by 2.2 to 6.0 points depending on which run you pick, with standard deviations above 1.5 points even at temperature 0 [15]. Providers say that temperature 0 is not deterministic [18], and a seed is only "best effort" [19]. You cannot remove the noise, so measure it.
2. Fix a set of **Benchmark Tasks**. Each one has a pinned Workspace commit, fixed Run Inputs, and an automatic grader that checks the final state of the Run's branch, ideally with tests the Workflow never saw [2][9][12].
3. Run **both** Workflow Versions (A = before, B = after) on **every** Benchmark Task, K times each, every Run in a fresh worktree from the same commit, with the order of A and B interleaved. This is a paired design. It removes the large variation in difficulty between tasks from the comparison [1].
4. Compute each Benchmark Task's difference in success rate, d_i = p̂_B,i − p̂_A,i. Report the mean difference with a 95% confidence interval: mean(d) ± t·sd(d)/√N, which is a standard error clustered on the task [1]. Check it with a sign-flip permutation test or a bootstrap over tasks.
5. Decide before running:
   - **Better** if the whole interval is above zero, or above a margin you care about.
   - **Worse** if it is wholly below zero.
   - **No meaningful difference** if it lies inside ±margin.
   - **Can't tell** otherwise. Then add Benchmark Tasks, which helps more than adding trials once K is about 3 to 5 (see the table below).
6. Report cost, Turns and duration beside success, with failed Runs included, and pass^k for reliability [5]. Read a sample of transcripts before believing a number [2].

## 1. Current standards and what each measures

| Standard                                                         | What a task is                                                                                                  | How it is graded                                                                                                                                                                                                                                                                                                                                         | How it handles repeats and variance                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **SWE-bench** [7], **SWE-bench Verified** [8]                    | A real GitHub issue plus the repository at the commit before the fix. The model must edit the code.             | The harness applies the patch in a Docker image (base, environment and instance layers [11]) and runs the tests. _FAIL_TO_PASS_ tests fail before the reference fix and pass after it. _PASS_TO_PASS_ tests pass both before and after [8]. "Resolved" means every FAIL_TO_PASS and every PASS_TO_PASS test passes; a partial pass is not resolved [10]. | The original harness has no repeat mechanism. Results are cached by `run_id`, so a rerun with the same id reuses the old result [9]. Verified is 500 tasks, filtered by humans from 1,699 samples, after 61.1% of those were flagged for tests that "may unfairly reject valid solutions" [8].                                                                                                                                         |
| **Terminal-Bench 2.0** and **Harbor** [12][13]                   | An instruction, a Docker image, tests, a human-written reference ("oracle") solution, and a time limit.         | Tests check the final state of the container, not the commands the agent ran. They are copied in only after the agent finishes [12].                                                                                                                                                                                                                     | Each model and agent pair is run at least 5 times, 32,155 trials in total, reported with 95% confidence intervals. Every task is checked so that the oracle solution passes and an adversarial "exploit agent" cannot cheat. The authors admit some nondeterminism remains from hardware and external APIs [12]. Harbor is the harness (Apache-2.0) and can run Claude Code, OpenHands and Codex CLI in containers, many at once [13]. |
| **τ-bench / τ²-bench** [5][6]                                    | A conversation between a tool-using agent and a simulated user, in a domain with a database.                    | Compares the final database state with the expected one.                                                                                                                                                                                                                                                                                                 | Introduced **pass^k**, the chance that _all_ k i.i.d. trials succeed, estimated without bias as E_task[C(c,k)/C(n,k)]. gpt-4o's pass^8 was below 25% in retail [5]. τ² adds a domain where both the agent and the user act on shared state [6].                                                                                                                                                                                        |
| **HumanEval / pass@k** [3][4]                                    | A function signature and docstring.                                                                             | Hidden unit tests.                                                                                                                                                                                                                                                                                                                                       | **pass@k**, the chance that at least one of k samples passes, estimated without bias from n ≥ k samples as 1 − C(n−c,k)/C(n,k) [4][5]. The reference code computes it as a product so it stays numerically stable [4].                                                                                                                                                                                                                 |
| **Agentic Benchmark Checklist (ABC)** [14]                       | A checklist for building benchmarks, not a benchmark.                                                           | It splits **task validity** (the task can be solved only by the intended ability) from **outcome validity** (the grader's verdict matches real success).                                                                                                                                                                                                 | Flaws such as weak tests in SWE-bench Verified, or τ-bench counting empty responses as success, can misjudge performance "by up to 100% in relative terms" [14]. Terminal-Bench reports its own ABC score [12].                                                                                                                                                                                                                        |
| **Inspect AI** (UK AISI) [20][21]                                | Dataset + solver + scorer, with Docker or other sandboxes. It can run external agents such as Claude Code [20]. | Scorers: text match, model-graded, or custom.                                                                                                                                                                                                                                                                                                            | `epochs=Epochs(5, "mean")` repeats each sample, and reducers include `mean`, `mode`, `pass_at_{k}`, `pass_k_{k}` and `at_least_{k}`. `stderr(cluster="…")` gives clustered standard errors [21]. MIT licence [22]. METR stopped maintaining its own Task Standard and now uses Inspect; the repository was archived on 7 Oct 2026 [23].                                                                                                |
| **Anthropic, "Demystifying evals for AI agents"** (Jan 2026) [2] | Defines _task_, _trial_, _grader_, _transcript_, _outcome_ and _harness_.                                       | "Choosing deterministic graders where possible, LLM graders where necessary." Grade the **outcome** in the environment, not what the agent claims.                                                                                                                                                                                                       | Run several trials per task. Start every trial from a clean environment: Claude once gained an unfair edge by reading the git history of earlier trials. A 0% pass rate across many trials "is most often a signal of a broken task". Read transcripts.                                                                                                                                                                                |
| **Miller, "Adding Error Bars to Evals"** (Anthropic, 2024) [1]   | Statistics for evals.                                                                                           | n/a                                                                                                                                                                                                                                                                                                                                                      | Five recommendations: standard errors from the Central Limit Theorem; clustered standard errors when questions are related; resample each question K times to cut variance; paired differences when comparing two models; and power analysis before running. The formulas are in section 2.                                                                                                                                            |
| **OpenAI evaluation best practices** [27]                        | Eval-driven development.                                                                                        | Metric-based, human, or an LLM judge (pairwise or pass/fail preferred; calibrate against humans first).                                                                                                                                                                                                                                                  | Evaluate where nondeterminism enters the system, and run evals on every change.                                                                                                                                                                                                                                                                                                                                                        |

**A practitioner's book, Dibia 2025 [37].** It covers evaluating and tuning multi-agent systems, and is useful for the design of a harness and its graders.

- **Evaluation-driven development:** define the success criteria, task suite, metrics, baselines and iteration plan before building anything (§10.2). One-click "run + eval" is what makes teams iterate (§10.2, quoting Eugene Yan).
- **The unit of evaluation is the trajectory:** the messages, tool calls, outcome and metadata such as timing and tokens (§10.3). Emitting OpenTelemetry events lets any past run be graded afterwards, without a run made just for evaluation (§10.3.2).
- **Public benchmarks are not your task.** Build private, domain-specific suites from fresh, unpublished tasks, which also avoids contamination (§10.8–10.8.1).
- **Optimisation is a loop:** measure → analyse → modify → validate → repeat. Tune the system first (instructions, tools, model choice, orchestration, termination conditions) before changing the model (§11.1–11.2).
- **Prompts are not portable between models.** Re-run the A/B comparison after switching models (§11.3.3).
- **Set termination conditions from eval data**, such as rounds to completion, token distribution and failure type (§11.3.5).
- **Start with the simplest pattern** and add complexity only when the eval shows a gain (§11.3.6).

**The book's gap: it does not treat non-determinism statistically.** Its worked comparison (§10.6) runs four configurations on 10 tasks, **one run per task**. It compares versions by the difference of mean scores, `improvement = (avg_v2 − avg_v1)/avg_v1`, with no repeated trials, no confidence intervals and no significance test. Some of its reported differences, such as 9.7 vs 9.3 on simple reasoning, are well within what run-to-run noise alone produces: single-run differences of 2–6 points appear between _identical_ agent configurations [15].

So this note uses Dibia [37] for _what to grade and how to build the harness_. It uses Miller [1], the agentic-variance results [15], and the pass^k work [5] to decide _whether "better" is real_. The two complement each other, and the book's own comparisons should not be taken as evidence of an effect.

**What these have in common (Fact):** a frozen environment for each task; an automatic check of the **final state** using tests the agent can't see; several trials per task; and results with confidence intervals. The 2025–26 literature adds that gains of 2–3 points from a single run "may reflect evaluation noise rather than genuine algorithmic progress" [15], and that reading logs finds shortcuts, such as an agent searching HuggingFace for the benchmark's answers [16].

## 2. Non-determinism

### 2.1 Why the same Run differs (Fact)

- **Sampling.** At temperature above 0 the next token is drawn at random.
- **Serving.** Even at temperature 0, results can differ between API calls, on Anthropic's own service and through cloud providers alike [18]. Thinking Machines traced most of this to the lack of _batch invariance_: kernel numerics depend on batch size, and batch size depends on server load. Of 1,000 completions at temperature 0, 80 were distinct. With batch-invariant kernels all 1,000 were identical, at about 1.6× the time [17]. You can only control that on hardware you run yourself (for Telemachus, possibly `ollama`; unverified whether Ollama is batch-invariant).
- **Seeds** are offered by OpenAI as "(mostly) deterministic" and may change when `system_fingerprint` changes [19]. The Claude Messages API documents no seed (I checked the glossary [18]; the full API reference was too long to read in full, so this is unverified there).
- **Agent dynamics.** Runs diverge early, within the first few percent of tokens, and the small differences grow into different strategies [15].
- **Environment.** Network access, machine resources, flaky tests and leftover state from earlier trials [2][12].

**What Telemachus controls today** (from the code): a Model Profile fixes the Provider and model, and a Run records both in `models` (ADR 0014, `src/engine/model-profile.ts`). Telemachus sets **no temperature, seed or top-p**. `createChatModel` in `src/engine/providers.ts` passes only the model and key, so each Provider's default applies. Subscription Providers run only the model and expose no sampling settings (ADR 0006). So the only lever is replication. That is also the right lever, because fixing temperature 0 would measure a Workflow under settings it is not used with, and would still not be deterministic [15][18].

### 2.2 The statistics

Notation:

- N Benchmark Tasks, indexed by i.
- Each variant (A, B) is run K times per task.
- s_{v,i,k} ∈ {0,1} is the grade of trial k of variant v on task i. Continuous grades work the same way.
- p̂_{v,i} = (1/K)·Σ_k s_{v,i,k} is the task's success rate under variant v.
- d_i = p̂_{B,i} − p̂_{A,i} is the paired difference on task i.

**Estimate of the effect:** d̄ = (1/N)·Σ_i d_i.

**Standard error, paired and clustered on the task** (Miller eq. 7 [1]): SE = sd(d)/√N, where sd(d) = √( Σ_i (d_i − d̄)² / (N − 1) ).

Treating the N·K trials as independent is wrong. Trials of one task are correlated, so the naive Bernoulli formula √(p(1−p)/(NK)) understates the error. Miller's eq. 4 adds the covariance within each cluster [1]. Averaging per task first and then using SE across tasks gives the same correction for balanced K.

**95% interval:** d̄ ± t_{N−1, 0.975}·SE. Miller uses z = 1.96 [1]. With fewer than about 30 tasks, use Student's t (standard practice).

**Check that does not assume normality** (Recommendation): a sign-flip permutation test on the d_i. It is exact for small N: enumerate all 2^N sign patterns, or sample 10⁴ of them. Miller prefers the analytic CLT standard error to the bootstrap [1]. _Revised:_ an earlier version also offered a bootstrap over whole tasks; bootstrap intervals undercover below about 100 items, so use the permutation test only ([LLM judge panels](llm-judge-panels.md)).

**McNemar's test** fits only K = 1, one paired binary outcome per task: it uses the discordant counts b (A passed, B failed) and c (A failed, B passed). Its χ² = (b−c)²/(b+c), or use the exact binomial version. With K > 1, use the per-task differences above.

**Why pairing matters** (Fact [1]): SE_paired = √(SE_A² + SE_B² − 2·SE_A·SE_B·Corr). Tasks vary in difficulty far more than variants differ, so the correlation between variants is high and pairing removes most of the error.

**Reliability measures** (Fact [5][4]): with n = K trials and c successes on a task:

- pass^k = mean_i C(c_i,k)/C(K,k), "does it work every time".
- pass@k = mean_i [1 − C(K−c_i,k)/C(K,k)], "does it work at least once".

Report pass@1 (the mean success rate) as the headline, pass^k (k ≤ K) as the pessimistic bound, and pass@k as the optimistic one, as [15] recommends. For a Workflow that a team relies on, pass^k is usually the figure that matters.

**Power: how many tasks and trials** (Miller eq. 9 [1]):

n = (z_{α/2} + z_β)² · (ω² + σ_A²/K_A + σ_B²/K_B) / δ²

- δ is the smallest effect you want to detect.
- ω² is the variance across tasks of the _true_ per-task difference.
- σ² is the average variance within a task, p_i(1−p_i) for binary grades.
- With α = 0.05 and 80% power, (1.96 + 0.84)² ≈ 7.85.

To find the minimum detectable effect for a fixed budget, rearrange: δ = 2.80·√((ω² + 2σ²/K)/n) (eq. 10).

The table below gives N, the Benchmark Tasks needed. The assumptions are illustrative, not measured: σ² = 0.15 (tasks of mixed difficulty) and α = 0.05, 80% power, two-sided. I computed it from eq. 9.

| Effect δ (points of success rate) | ω²   | K = 1 | K = 3 | K = 5 | K = 10 |
| --------------------------------- | ---- | ----- | ----- | ----- | ------ |
| 20                                | 0.02 | 63    | 24    | 16    | 10     |
| 15                                | 0.02 | 112   | 42    | 28    | 18     |
| 10                                | 0.02 | 252   | 95    | 63    | 40     |
| 5                                 | 0.02 | 1005  | 377   | 252   | 157    |
| 20                                | 0.05 | 69    | 30    | 22    | 16     |
| 10                                | 0.05 | 275   | 118   | 87    | 63     |

What the table shows:

- Repeated trials help most from K = 1 to K ≈ 5.
- After that the ω² term, which K can't shrink, dominates. More _tasks_ then beat more _trials_.
- With a hand-sized suite of 10–30 Benchmark Tasks you can detect changes of roughly 15–20 points, not 5. Decide δ before you run.
- After a first benchmark, plug in your own measured σ² and estimate ω² from the data: ω² ≈ var(d) − (σ_A² + σ_B²)/K.

### 2.3 Worked example

12 Benchmark Tasks, K = 5 Runs of each variant, binary grade. The successes per task:

| Task     | 1   | 2   | 3   | 4   | 5   | 6   | 7   | 8   | 9   | 10  | 11  | 12  |
| -------- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A (of 5) | 4   | 3   | 3   | 5   | 1   | 2   | 1   | 4   | 2   | 4   | 1   | 3   |
| B (of 5) | 5   | 4   | 3   | 5   | 2   | 4   | 1   | 5   | 3   | 3   | 2   | 5   |
| d_i      | .2  | .2  | 0   | 0   | .2  | .4  | 0   | .2  | .2  | −.2 | .2  | .4  |

Computed with a short script; the numbers are rounded.

- Overall success: A = 55%, B = 70%.
- d̄ = 0.150, sd(d) = 0.173, SE = 0.173/√12 = 0.050.
- t_{11, 0.975} = 2.201, so the 95% interval is 0.150 ± 0.110 = **[+4.0, +26.0] points**.
- The sign-flip permutation test gives p = 0.031 (exact, 4,096 patterns). A bootstrap over tasks (20,000 resamples) gives [+5.0, +23.3].
- pass^3: A = 0.21, B = 0.425. pass@3: A = 0.88, B = 0.95.

**Decision with a margin of 0: better.** With a margin of +5 points, the lower bound (+4.0) falls below it, so the result is "probably better, not proven by 5 points". Add tasks.

**The same data analysed wrongly.** Comparing the two overall rates with task-clustered errors but _unpaired_ gives SE = √(0.080² + 0.078²) = 0.112 and an interval of about ±0.25, which reads "can't tell". Pooling all 120 trials as independent gives SE = 0.087: too small for each variant, yet still wider than the paired SE. Pairing is what makes a small suite informative.

### 2.4 Caveats (Fact, unless marked)

- **Stopping when it looks good.** Checking the interval after every batch and stopping once it excludes 0 inflates false positives. Fixed-sample p-values become "wholly unreliable" when the sample size is chosen by looking at the results [36]. Recommendation: fix N and K in advance, or use always-valid sequential intervals [36].
- **Multiple comparisons.** Comparing several variants, several metrics, or every Step separately at α = 0.05 will produce false wins. Recommendation: name one primary metric (success rate) in advance, and treat the others as guardrails or exploration. When many comparisons are unavoidable, use Holm or Benjamini–Hochberg corrections. These are standard methods, not re-read for this note.
- **Drift over time.** Provider-side behaviour changes with load [17] and backend changes [19]. Recommendation: interleave A and B Runs in random order and in the same time window. Never compare today's B with last month's A.
- **Benchmark variance is rarely measured** even in model evaluation [34]. Practice in NLP has long under-used significance testing [35].

## 3. Grading options

| Grader                                                                                                   | Strengths                                                                                                       | Weaknesses                                                                                                                                                                                                                                | Use in Telemachus                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Hidden tests on the final state** (SWE-bench FAIL_TO_PASS / PASS_TO_PASS [8][10], Terminal-Bench [12]) | Objective, cheap, reproducible [2].                                                                             | Tests can be too narrow, rejecting valid fixes, or too weak, accepting wrong ones [8][14]. Tests can be flaky.                                                                                                                            | Primary grader for code-changing Workflows. Run the tests on the Run's branch after the Run, with tests the Workflow could not read.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Build, lint and type check, or a diff property** (files touched, no edits outside allowed paths)       | Deterministic and cheap.                                                                                        | Shows the work is possible, not that it is correct.                                                                                                                                                                                       | PASS_TO_PASS-style guardrails.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **Output Field checks**                                                                                  | Telemachus already checks declared Output Fields (ADR 0011).                                                    | They show the shape of an Output, not its quality.                                                                                                                                                                                        | Exact-match grading when a Benchmark Task has a known answer, e.g. a verdict.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **LLM judge with a rubric**                                                                              | Grades open-ended Outputs such as release notes [2][27].                                                        | Biased by position [25], by length and toward its own outputs [24][26], and limited in reasoning [24]. Strong judges agreed with humans over 80% of the time, about as often as humans agree with each other [24]. Not deterministic [2]. | Only where tests can't judge. Use a judge from no provider that only one variant uses (self-preference is provider-wide); grade each Output on its own, pass/fail or a score, rather than pairwise; measure agreement with human labels by a chance-corrected statistic (Cohen's κ), screening on 30–50 labels and trusting the judge only from about 100; keep the judge's Model Profile fixed across A and B. _Revised_ by [LLM judge panels](llm-judge-panels.md), which also finds that a panel of strong judges does not reliably beat its best member. |
| **Human grading**                                                                                        | The reference standard [2].                                                                                     | Slow and expensive.                                                                                                                                                                                                                       | Calibrating judges, and auditing a sample of transcripts [2][16].                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Secondary outcomes**: cost, tokens, Turns, Visits, attempts, duration                                  | Already measured for each Step and Visit (`src/engine/measurements.ts`). HAL reports cost beside accuracy [16]. | Not quality.                                                                                                                                                                                                                              | Guardrails reported with intervals the same way, e.g. "B is better and costs +$0.04 ± 0.02 per Run".                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Process measures** (Guard rejections, retries, loop count, refused tools or skills)                    | Explain _why_ a variant wins.                                                                                   | Easy to over-read.                                                                                                                                                                                                                        | Diagnostics, not the decision metric.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

Anthropic's ordering applies: deterministic graders where possible, LLM graders where necessary, humans to calibrate [2]. Dibia [37] gives the same advice and adds some practical points.

- **Checks from expert judgement.** Turn expert judgement into checks. Prefer deterministic ones (tests, coverage, type checks, error rates) whenever ground truth exists. Use an LLM judge for nuanced quality, and combine the two with the cheap deterministic checks first. Validate that each metric correlates with expert judgement, and watch for metrics that can be gamed (§10.4.2–10.4.4).
- **Reference-based and reference-free scoring.** Reference-based scoring compares with an expected answer: exact, contains or fuzzy match. Reference-free scoring rates qualities such as helpfulness or efficiency. Process metrics check which tools were chosen and in what order, because an agent can "get lucky" on the outcome (§10.5.1).
- **Pairwise over absolute.** Asking "which is better?" is often more reliable than an absolute score, and scores can be split by dimension (§10.5.3). This agrees with [27], provided position bias is controlled [25]. _Revised:_ later sources disagree. Pairwise preferences flip about four times as often as absolute grades under wordy or assertive distractors, and position bias is worst when the two answers are close, as two Workflow Versions usually are. See [LLM judge panels](llm-judge-panels.md).
- **Debug the judge.** In the book's example the LLM judge had a verbosity bias that penalised the longer multi-agent transcripts. Correcting it through the judge's instructions moved one configuration's score from 6.82 to 9.30 out of 10. A second bug was in the weight normalisation of a composite judge. Lesson: log the judge's reasoning and inspect it like any other code (§10.6.3). A judge bug can be larger than the effect you are measuring.
- **Answer extraction.** Deciding which message holds the answer (the last non-empty one, the last assistant message, or all of them) is a source of grading error in free-form agents (§10.3.3). In Telemachus, Output Fields (ADR 0011) make it explicit: grade a named field of a named Step's Output, never "the last message".

## 4. Reproducibility checklist

Each item says whether Telemachus records it today.

- [ ] **Workspace snapshot pinned**: a commit SHA for each Benchmark Task. Today a Run starts from the Workspace's `HEAD` (`createWorktree` in `src/engine/workspace-git.ts`) and records `baseCommit`. There is no way to choose another commit.
- [ ] **A fresh worktree for every trial**, deleted or kept apart afterwards. Telemachus creates one worktree and one `telemachus/run-<id>` branch per Run. The isolation has a gap: Run worktrees share the Workspace's git repository, and the shell tool runs in the worktree (`src/engine/shell-tool.ts`). So a Step can run `git log --all` and read _earlier Runs' branches_, including another variant's solution to the same Benchmark Task. Anthropic saw this exact leak [2]. Recommendation: grade in, or run in, a clone that has no Run branches, or delete each trial's branch once it is graded.
- [x] **Workflow Version pinned**: the commit of the Workflow file. Draft Runs are flagged (`src/engine/draft-detection.ts`) and must be excluded from a benchmark.
- [x] **Model pinned and recorded**: the Run's `models` gives the Model Profile, Provider and model for each Step. Use dated model IDs where the Provider offers them. An alias that moves (e.g. `latest`) breaks repeatability (Recommendation).
- [ ] **Sampling settings recorded**: Telemachus sets none, so whatever the Provider's default is applies. Record the Telemachus version and the SDK versions too (Recommendation).
- [ ] **Skills, `AGENTS.md`, MCP servers and their versions** belong to the snapshot. MCP servers fetched with `npx` on first use can change between trials (Recommendation: pin versions).
- [ ] **Hidden tests kept outside the Workspace snapshot**, copied in only for grading [12].
- [ ] **The grader validated**: a reference solution passes it and an empty change fails it [12][14]. A Benchmark Task that fails in every trial is suspect [2].
- [ ] **Flaky tests found**: run the grader several times on the reference solution, and drop or quarantine tests that disagree with themselves (Recommendation).
- [ ] **No Operator variance**: no human answers or approvals during a benchmark (see below).
- [ ] **Contamination**: tasks taken from public repositories may be in training data. Prefer tasks from the Workspace's own private history. Terminal-Bench notes that a canary string is only a partial safeguard [12].
- [ ] **Network, rate limits and subscription limits**: a Run stopped by a subscription limit pauses (`limit-reached`). A benchmark must either wait and resume it, or count it as an infrastructure error. It must never silently drop it (Recommendation).
- [ ] **Every trial kept**: failures, timeouts and Turn-limit failures count as failed trials, not as missing data. Infrastructure errors are reported separately, as SWE-bench does [9].

## 5. A proposed benchmark setup for Telemachus

Everything in this section is a **Recommendation** unless it cites code.

### 5.1 What exists already

- **Per-Run JSON record** (ADR 0005, ADR 0012, `src/engine/runs.ts`). It holds `workflowVersion`, `draft`, `models`, `inputs`, `status`, `outputs`, per-Step and per-Visit `measurements` (tokens, cost, Turns, attempts, Visits, duration, Operator Questions), `approvals`, `events` (including every tool call), `branch`, `worktree`, `baseCommit` and `traceId`.
- **OpenTelemetry GenAI spans** for each Run, Step, model call and tool call, sent to Langfuse when it is configured (ADR 0004, `src/engine/telemetry.ts`).
- **The Performance screen** (`src/engine/performance.ts`). It averages succeeded, non-Draft Runs for each Workflow Version and set of models. Three limits matter for benchmarking:
  - It **leaves out failed Runs**, so cost and success are measured only on survivors, and it shows no success rate.
  - It shows **no spread or interval**.
  - It compares whichever Runs happened, on whatever Run Inputs, and not paired on the same Benchmark Task.
- Together, the Run record and its trace are the "trajectory" Dibia names as the unit of evaluation [37 §10.3]. Because they are kept for every Run, a grader can be run on any past Run afterwards, as [37 §10.3.2] recommends. A Benchmark Run still needs fresh Runs for the paired, replicated design, but grader changes can be checked by re-grading old Runs.
- **Evals** were in the v1 spec as scores attached to Steps and were later **removed** (`docs/specs/0001-telemachus-v1.md`, "Changed since v1"). There is no grader in Telemachus today.

### 5.2 Benchmark Task

A **Benchmark Task** is one fixed problem for a Workflow. It is not a Step: the glossary keeps "task" away from Step, so the name needs a glossary entry. It holds:

```yaml
# .telemachus/benchmarks/<benchmark>/tasks/<task-id>.yaml  (illustrative format)
id: fix-date-parsing
workspaceCommit: 3f2a9c1... # the snapshot every trial starts from
inputs: { issue: "Dates before 1970 parse as null…" } # Run Inputs
grader:
  kind: command # command | output-field | judge
  setup: cp -r $TASK_DIR/hidden-tests tests/hidden # copied in after the Run, never visible to Steps
  run: npm test -- tests/hidden # exit 0 = pass; or a JSON score on stdout
  timeoutSec: 600
reference: reference.patch # must pass the grader; an empty change must fail it
```

A judge grader names its own Model Profile and rubric, and is calibrated against human labels as in §3. A Benchmark is a named set of Benchmark Tasks, and it lives in the Workspace so the whole team gets the same one. Its tasks should be private and drawn from the Workspace's own work, not a public benchmark [37 §10.8].

Dibia separates a quick "mini" run (one task per suite, about 2 minutes) from a "full" run [37 §10.6]. A Benchmark could offer the same split, with one difference: **a quick run is a smoke test, never a verdict.** With N and K that small, the interval is far too wide to show anything (see the table in §2.2).

### 5.3 Benchmark Run

A **Benchmark Run** compares variants A and B. Each variant is a Workflow Version, meaning a commit of the same Workflow file. One Model Profile set may also be pinned against another. The Benchmark Run:

1. **Checks before spending anything.** Both variants are committed (no Draft). The reference solution of every Benchmark Task passes its grader, and an empty change fails it. N, K, the primary metric, δ and the margin are fixed in advance, and the expected minimum detectable effect is shown from the eq. 10 formula, so the Designer knows what the budget can prove.
2. **Plans N × 2 × K Runs in random interleaved order.** Concurrency is capped, so rate limits don't bias one variant.
3. **For each trial**, it creates a worktree at the Benchmark Task's `workspaceCommit`. This needs a base commit option on `createWorktree`, which today always uses `HEAD`. It reads the variant's Workflow _at its commit_ (`WorkspaceGit.fileAt` already exists for reading Workflows back) instead of from the working copy. Then it starts the Run with its Run Inputs:
   - **Operator Questions:** start with answering off. `startRun(workflowId, inputs, { answering: false })` already exists (`src/engine/index.ts`), so every question closes as `no-operator`. This is reproducible but changes behaviour, so say so in the report.
   - **Approval Guards:** these need an Operator. Either approve automatically with a policy recorded in the Benchmark Run, or benchmark only Workflows without Guards. A human approving during a benchmark adds variance and bias, because the human sees which variant it is.
4. **Grades** after the Run ends, in a clean checkout of the Run's branch that has no other Run branches. It copies in hidden tests, runs the grader, and stores the grade. If Langfuse is configured, it also attaches the grade as a score to the Run's trace with `langfuse.score.create({ traceId, name, value })` [31].
5. **Cleans up.** It removes the trial's worktree and deletes its branch once graded, so later trials can't read it, unless the Designer asks to keep the branches.

### 5.4 What to record

One **Benchmark record**, a JSON file next to the Run records, in the spirit of ADR 0005. It holds:

- The variants: Workflow Versions and resolved models.
- N, K, δ, the margin, and the random order used.
- For each trial: the Benchmark Task, the variant, the Run id, the grade, status, error kind (Workflow failure or infrastructure), and `measurements.total`. These come from the Run record, so nothing new is measured inside a Run.
- The Telemachus version and the Providers' model IDs.

Langfuse datasets and experiments [29][30] could mirror this. `langfuse.experiment.run` accepts local data, a task function and evaluators [30]. But ADR 0004 keeps the telemetry backend swappable and Langfuse optional, so the local record should stay the source of truth.

### 5.5 Report

- **Headline:** success rate of A and of B, and **d̄ with a 95% interval** (paired, task-clustered), plus the verdict.
- **Reliability:** pass^k and pass@k for each variant (k ≤ K).
- **Guardrails, each with a paired interval:** cost per Run, Turns, duration and Visits. Failed Runs are included, and their cost counts.
- **Per Benchmark Task:** a strip of trial results (A ▢▢■■■ vs B ■■■■■), so the Designer sees _where_ the change helped or hurt, plus links to the transcripts and traces of a disagreeing pair to read [2].
- **Validity notes:** infrastructure errors, tasks at 0% or 100% in both variants (they carry no information about the difference and suggest a task that is broken or saturated [2]), the judge's agreement with humans if a judge was used, and "Operator Questions unanswered; Guards auto-approved" when that applies.

### 5.6 Decision rule

Fix these before the Benchmark Run starts:

- **Primary metric:** mean success rate (pass@1), paired on the Benchmark Task.
- **Margin m:** the smallest gain worth having, e.g. 5 points. **Cost guardrail:** an increase in cost per Run that would be unacceptable.

| 95% interval of d̄        | Verdict                                                                                       |
| ------------------------ | --------------------------------------------------------------------------------------------- |
| Lower bound > m          | **Better**                                                                                    |
| Lower bound > 0, but ≤ m | **Better, but not by the margin**: probably real, maybe not worth it                          |
| Upper bound < 0          | **Worse**                                                                                     |
| Wholly inside (−m, +m)   | **No meaningful difference** (an equivalence test with 95% intervals; TOST strictly uses 90%) |
| Otherwise                | **Can't tell**: add Benchmark Tasks, using the measured ω² and σ² in eq. 9                    |

If B is better but breaks the cost guardrail, the verdict says both, and the Designer decides. Dibia's multi-agent configuration used 43× the tokens of the direct model for its gains [37 §10.6], which shows why the guardrail belongs in the verdict.

This rule takes the place of comparing mean scores directly, e.g. `(avg_B − avg_A)/avg_A` from one Run per task [37 §10.6]. That comparison cannot tell a real gain from noise.

Over many changes, the Benchmark Run is the "validate" step of the measure → analyse → modify → validate loop [37 §11.1]. Re-run it whenever a Model Profile is repointed, because instructions tuned for one model may not carry over to another [37 §11.3.3]. Performance already keeps Runs on different models apart for this reason (`src/engine/performance.ts`).

### 5.7 Reuse or build

| Tool                                               | Fit                                                                                                                                                                                                                                                                    | Licence                               |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| **Inspect AI** [20][21]                            | It has the best statistics built in (epochs, reducers, clustered stderr) and can run external agents in sandboxes. Using it would mean wrapping a Telemachus Run as an Inspect solver, run from Python, which is a second runtime. A good model to imitate.            | MIT [22]                              |
| **Harbor** [13]                                    | Container trials for agent CLIs, at scale. Its task format (instruction, environment, tests, oracle solution) is a good model for a Benchmark Task. Driving Telemachus from it would need Telemachus to run headless in a container: unverified whether it does today. | Apache-2.0 [13]                       |
| **Langfuse datasets and experiments** [29][30][31] | Already wired in through OpenTelemetry. Good for storing scores and comparing runs in its UI. It computes no paired intervals (unverified; none were documented on the pages read).                                                                                    | MIT core, `ee/` folders excepted [32] |
| **promptfoo** [33]                                 | `--repeat` and assertions; built for prompt and response tests, not for multi-Step Runs on a repository.                                                                                                                                                               | Unverified (believed MIT)             |
| **OpenAI Evals, Braintrust**                       | Not examined in depth for this note.                                                                                                                                                                                                                                   | Unverified                            |

**Recommendation:** build a thin Benchmark Run in Telemachus. It reuses the Run engine, worktrees, Run records and traces, which no external harness understands. Copy Inspect's statistics (epochs, `pass_k`, clustered stderr) and Harbor/Terminal-Bench's task design (hidden tests, oracle check), and optionally export scores to Langfuse.

### 5.8 Candidate ADRs (not written)

1. **Benchmarks are paired, replicated and graded outside the Run.** Grades never affect routing, as the removed v1 Evals promised (spec story 40), and the decision rule is fixed in advance.
2. **A Benchmark record is a local JSON file, and Langfuse is an optional mirror.** This extends ADRs 0004 and 0005.
3. **A Run may start from a chosen commit and a chosen Workflow Version.** This changes `createWorktree` and how a Run reads its Workflow, and affects Draft detection.
4. **Run isolation from other Runs' branches.** A Step's shell can see other Runs' branches today. That matters beyond benchmarking.

The glossary would also need **Benchmark**, **Benchmark Task**, **Benchmark Run** and **Trial** (or **Benchmark trial**), with "task" kept apart from Step.

## What I could not verify

- The full text of Chen et al. [3] (the PDF would not extract). The pass@k estimator is cited from OpenAI's reference code [4] and the restatement in τ-bench [5].
- Whether the Claude Messages API has a seed parameter (the reference page was too long to read in full).
- The LangChain chat models' default temperatures in Telemachus's dependency versions.
- Whether Ollama inference is batch-invariant.
- The licences of promptfoo and Braintrust, and the current state of OpenAI Evals.
- Whether Langfuse offers paired statistics.
- Papers from September 2026 that turned up in search but were not read: "Identical Runs, Different Results" (arXiv 2609.33812) and "Analyzing and Mitigating Cost-Inefficient Behaviors in Coding Agents" (arXiv 2609.30725).
- The McNemar, Holm and Benjamini–Hochberg procedures are standard textbook methods and were not re-read for this note.
- The table in §2.2 rests on assumed σ² and ω². Measure them on your own Benchmark Tasks.

## Sources

1. E. Miller, "Adding Error Bars to Evals: A Statistical Approach to Language Model Evaluations", arXiv:2411.00640, Nov 2024. <https://arxiv.org/abs/2411.00640> (formulas from <https://arxiv.org/html/2411.00640>)
2. Anthropic Engineering, "Demystifying evals for AI agents", 9 Jan 2026. <https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents>
3. M. Chen et al., "Evaluating Large Language Models Trained on Code", arXiv:2107.03374, 2021. <https://arxiv.org/abs/2107.03374>
4. OpenAI, `human-eval` reference implementation, `estimate_pass_at_k`. <https://github.com/openai/human-eval/blob/master/human_eval/evaluation.py>
5. S. Yao, N. Shinn, P. Razavi, K. Narasimhan, "τ-bench: A Benchmark for Tool-Agent-User Interaction in Real-World Domains", arXiv:2406.12045, 2024. <https://arxiv.org/abs/2406.12045>
6. V. Barres et al., "τ²-Bench: Evaluating Conversational Agents in a Dual-Control Environment", arXiv:2506.07982, 2025. <https://arxiv.org/abs/2506.07982>
7. C. E. Jimenez et al., "SWE-bench: Can Language Models Resolve Real-World GitHub Issues?", ICLR 2024, arXiv:2310.06770. <https://arxiv.org/abs/2310.06770>
8. OpenAI, "Introducing SWE-bench Verified", Aug 2024 (updated Feb 2025). <https://openai.com/index/introducing-swe-bench-verified/>
9. SWE-bench documentation, Evaluation guide. <https://www.swebench.com/SWE-bench/guides/evaluation/>
10. SWE-bench source, `swebench/harness/grading.py`. <https://github.com/SWE-bench/SWE-bench/blob/main/swebench/harness/grading.py>
11. SWE-bench documentation, Harness reference. <https://www.swebench.com/SWE-bench/reference/harness/>
12. M. A. Merrill, A. G. Shaw et al., "Terminal-Bench: Benchmarking Agents on Hard, Realistic Tasks in Command Line Interfaces", arXiv:2601.11868, Jan 2026. <https://arxiv.org/abs/2601.11868>
13. Harbor framework repository. <https://github.com/harbor-framework/harbor>
14. Y. Zhu et al., "Establishing Best Practices for Building Rigorous Agentic Benchmarks" (Agentic Benchmark Checklist), arXiv:2507.02825, 2025. <https://arxiv.org/abs/2507.02825>
15. B. H. Bjarnason, A. Silva, M. Monperrus, "On Randomness in Agentic Evals", arXiv:2602.07150, 2026. <https://arxiv.org/abs/2602.07150>
16. S. Kapoor et al., "Holistic Agent Leaderboard: The Missing Infrastructure for AI Agent Evaluation", arXiv:2510.11977, 2025. <https://arxiv.org/abs/2510.11977>
17. H. He and Thinking Machines Lab, "Defeating Nondeterminism in LLM Inference", 10 Sep 2025. <https://thinkingmachines.ai/blog/defeating-nondeterminism-in-llm-inference/>
18. Anthropic, Claude Platform glossary, "Temperature". <https://platform.claude.com/docs/en/about-claude/glossary>
19. OpenAI API docs, Advanced usage, "Reproducible outputs". <https://developers.openai.com/api/docs/guides/advanced-usage>
20. UK AI Security Institute, Inspect AI documentation. <https://inspect.aisi.org.uk/>
21. Inspect AI, Scoring metrics (epochs, reducers, clustered stderr). <https://inspect.aisi.org.uk/metrics.html>
22. Inspect AI licence (MIT). <https://github.com/UKGovernmentBEIS/inspect_ai/blob/main/LICENSE>
23. METR Task Standard repository (archived). <https://github.com/METR/task-standard>
24. L. Zheng et al., "Judging LLM-as-a-Judge with MT-Bench and Chatbot Arena", NeurIPS 2023 Datasets and Benchmarks, arXiv:2306.05685. <https://arxiv.org/abs/2306.05685>
25. P. Wang et al., "Large Language Models are not Fair Evaluators", arXiv:2305.17926, 2023. <https://arxiv.org/abs/2305.17926>
26. A. Panickssery, S. R. Bowman, S. Feng, "LLM Evaluators Recognize and Favor Their Own Generations", arXiv:2404.13076, 2024. <https://arxiv.org/abs/2404.13076>
27. OpenAI API docs, "Evaluation best practices". <https://developers.openai.com/api/docs/guides/evaluation-best-practices>
28. Anthropic, Claude Platform docs, "Create strong empirical evaluations". <https://platform.claude.com/docs/en/test-and-evaluate/develop-tests>
29. Langfuse docs, Experiments overview (datasets, dataset items, experiment runs). <https://langfuse.com/docs/evaluation/experiments/overview>
30. Langfuse docs, Experiments via SDK. <https://langfuse.com/docs/evaluation/experiments/experiments-via-sdk>
31. Langfuse docs, Custom scores. <https://langfuse.com/docs/evaluation/evaluation-methods/custom-scores>
32. Langfuse licence. <https://github.com/langfuse/langfuse/blob/main/LICENSE>
33. promptfoo docs, Command line (`eval --repeat`). <https://www.promptfoo.dev/docs/usage/command-line/>
34. L. Madaan et al., "Quantifying Variance in Evaluation Benchmarks", arXiv:2406.10229, 2024. <https://arxiv.org/abs/2406.10229>
35. R. Dror, G. Baumer, S. Shlomov, R. Reichart, "The Hitchhiker's Guide to Testing Statistical Significance in Natural Language Processing", ACL 2018. <https://aclanthology.org/P18-1128/>
36. R. Johari, L. Pekelis, D. J. Walsh, "Always Valid Inference: Bringing Sequential Analysis to A/B Testing", arXiv:1512.04922. <https://arxiv.org/abs/1512.04922>
37. V. Dibia, _Designing Multi-Agent Systems_, self-published ebook, 2 Nov 2025: ch. 10 "Evaluating Multi-Agent Systems", ch. 11 "Optimizing Multi-Agent Systems". Supplied by the user as an EPUB; both chapters were read in full when this note was written. No URL.
