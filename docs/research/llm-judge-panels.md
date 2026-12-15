# LLM judge panels for grading Workflow Trials

Research note, December 2026. This extends `docs/research/workflow-benchmarking.md` (called "the base note" below: §2 statistics, §3 Graders, its references [24]–[28] and [37]). It does not repeat what the base note already says.

The question: when an LLM judge is the **Grader** for a **Benchmark Case**, is a panel of judges from several model families more reliable than one judge, and how should it be built? It also covers pairwise versus pass/fail judging, how a pairwise preference becomes a **Verdict** with a confidence interval, position bias, calibration against human labels, and self-preference.

Labels:

- **Fact** means stated in the cited source. I read the paper's HTML or abstract myself, and the note says which.
- **Computed** means arithmetic I did from a cited formula.
- **Recommendation** means my proposal for Telemachus, not a sourced claim.
- **Unverified** means I could not check it against a primary source.

Citations like [P3] refer to [Sources](#sources). They are numbered separately from the base note's references, which appear here as "base [24]".

## Short answer

1. **A panel is not reliably better than the best single judge.** The first panel paper (PoLL, 3 small judges from 3 families) beat a single GPT-4 judge on agreement with humans, at about one-seventh of the cost [P1]. But a 2026 study of 9 frontier judges from 7 families found that their errors were so correlated that the panel carried about 2 independent votes. Its majority vote matched or lost to the best single judge on every task: +0.2, −6.5, −2.5 and −2.8 points [P2]. The two results are compatible. A panel of weak, diverse judges can beat one mid-strength judge. It does not reliably beat the strongest judge available.
2. **The gain from a panel is capped by how correlated its judges are, not by its size or voting rule.** By the Kish formula, n_eff = k / (1 + (k−1)·φ̄) [P2], 9 judges with mean error correlation 0.4 are worth 2.1 independent votes. The first 5 judges gave about 90% of the achievable independence [P2]. Sharing a model family is not the only source of correlation: cross-family pairs were among the most correlated [P2], and more capable models make more similar mistakes [P3].
3. **Aggregation rules matter little.** Dawid–Skene, accuracy-weighted and correlation-weighted voting closed at most about 11% of the gap between the panel's accuracy and what independent judges would have reached [P2]. Use a majority for pass/fail and a mean for scores, as PoLL did [P1].
4. **Use a panel to find hard items, not to average them away.** Panel disagreement marks the items where a judge is unreliable [P5][P16]. In code tasks, an extra deterministic check helped only on items the panel had split by one vote, and helped nothing elsewhere [P16]. Escalating only uncertain items, from cheap judges to strong ones and then to humans, kept agreement with humans above a guaranteed 80% while still covering about 80% of the test items [P15].
5. **Pairwise is not clearly better than absolute.** This disagrees with the base note's §3. On MT-Bench, GPT-4's single-answer grades agreed with its own pairwise verdicts 97% of the time when ties are excluded [P6]. Pairwise preferences flipped under distractors (assertive, wordy or flattering text) in about 35% of cases, against 9% for absolute scores. The authors favour absolute grading for correctness and instruction-following [P7]. Position bias is worst when the two answers are close in quality [P5], and a Benchmark Run of two Workflow Versions is exactly that case.
6. **If you judge pairwise, judge both orders and count a split as a tie** [P6]. Then compute a per-Case score and apply the base note's paired statistics with the Benchmark Case as the cluster (see §4).
7. **Calibrate with more labels than the base note says.** The base note proposes 30–50 human-labelled Outputs. At n = 50, a κ of 0.7 has a 95% interval of about ±0.20 (Computed, §5). That is enough to reject a bad judge, not to certify a good one. High agreement with humans also does not make the judge safe to use as ground truth [P12].
8. **Don't let the judge share a provider or lineage with the Workflow it grades.** Judges favour their own outputs [P6], text that is familiar to them (low perplexity) [P9], models similar to themselves [P3], their own provider's models [P11] and models trained on their outputs [P10].

## 1. Panels against a single judge: the evidence

### 1.1 For panels (Fact)

- **PoLL** [P1] (HTML read). The panel was Command R, Claude 3 Haiku and GPT-3.5: k = 3, all from different families. It used max voting for binary QA judgements and average pooling for 1–5 scores. Cohen's κ against human labels, GPT-4 alone versus PoLL:

  | Dataset  | GPT-4 | PoLL  |
  | -------- | ----- | ----- |
  | NQ       | 0.627 | 0.763 |
  | TriviaQA | 0.841 | 0.906 |
  | HotpotQA | 0.830 | 0.867 |

  On Arena-Hard, the Pearson correlation with Chatbot Arena rankings was 0.917 for PoLL against 0.817 for GPT-4.

  The authors put PoLL's cost at "over seven times less expensive" than GPT-4 Turbo, comparing list prices per token. GPT-4's κ on NQ ranged from 0.518 to 0.725 depending on how the prompt was worded, so part of the gap is GPT-4's sensitivity to the prompt.

  Limitations the authors state: only three settings were tested, maths and reasoning were not, and the choice of panel members was left open.

- **ChatEval** [P13] (HTML read) used multi-agent debate on FairEval. For ChatGPT, accuracy rose from 53.8% to 60.0% (κ 0.27 to 0.33). For GPT-4 it rose from 61.3% to 63.8% (κ 0.36 to 0.40). With the same role prompt for every agent, the gain disappeared (53.8%, κ 0.25). Accuracy peaked with 3–4 roles, and more discussion turns did not help. These agents are one model with different personas, not different families.
- **Language Model Council** [P14] (abstract only): a council of 20 LLMs ranked more consistently with a human study than any single judge did.
- **Shi et al.** [P5] suggest majority voting across several capable judges as "practically useful" against position bias (HTML read). It is a suggestion, not a tested intervention.

### 1.2 Against, or limiting, panels (Fact)

- **Kohli 2026** [P2] (HTML read; a single-author preprint, not peer reviewed). Nine judges from 7 families: GPT-4o, GPT-4o-mini, Claude Sonnet 4.5, Gemini 2.5 Pro, Llama 4 Maverick and Scout, Qwen3-32B, Mistral Large 3 and DeepSeek-V3.

  | Task        | 9-judge majority | Best single judge | n_eff (Kish)               |
  | ----------- | ---------------- | ----------------- | -------------------------- |
  | MNLI        | 72.0%            | 71.8%             | 2.18                       |
  | SNLI        | 77.7%            | 84.2%             | 2.35                       |
  | AlphaNLI    | 88.7%            | 91.2%             | 2.48                       |
  | RewardBench | 92.7%            | 95.5%             | 1.99 (pairwise preference) |

  Further findings:
  - Asking for chain-of-thought made the judges more correlated (n_eff 1.94).
  - Human annotators had about twice the n_eff (4.0–5.8).
  - The authors suggest treating a panel with n_eff/k < 0.5 with caution.

  Limits: classification and binary preference tasks only; no open-ended generation or code review. Those are the cases Telemachus would grade.

- **Goel et al.** [P3] (abstract read): judges score models similar to themselves more highly, and "model mistakes are becoming more similar with increasing capabilities". A panel of frontier models therefore shares blind spots.
- **Shu 2026** [P16] (abstract read; single author): on code benchmarks, adding a test-execution signal changed the outcome only on queries where the panel was split by one vote. On those queries it added 10.4 to 23.3 points, and nothing elsewhere.

### 1.3 Reading the two together

PoLL compared a diverse panel of _cheap_ judges with one _mid-strength_ judge, on short-answer QA where the judges' errors are fairly independent. Kohli compared a panel with its own _best member_. No primary source I found shows a panel of frontier judges beating the best frontier judge on open-ended or agentic output. The cost advantage holds only when the panel's members are cheap models.

### 1.4 Does a panel reduce position, length and self-preference bias?

| Bias            | Evidence on panels                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Self-preference | **Yes, by dilution** (Fact [P1]). In PoLL, GPT-4 ranked another GPT-4 variant 2nd when it was really 4th, and PoLL's spread of deviation from humans was the smallest (sd 2.2 against 6.1 for GPT-3.5). A panel dilutes one member's self-preference. It does not remove a preference the members share, which is the similarity effect in [P3].                                                                                                                                                                                                           |
| Position        | **Not shown.** No paper I read measured a panel's position bias. Shi et al. [P5] find position bias "varies significantly across judges", and some judges favour the first answer and some the second (preference fairness from −0.13 to +0.22). Averaging judges whose biases run in opposite directions would partly cancel them. That is my inference, unverified. Scoring both orders works for any judge (§3).                                                                                                                                        |
| Length          | **Not shown.** Susceptibility differs by model: under a "repetitive list" attack, Claude-v1 and GPT-3.5 failed 91.3% of the time and GPT-4 8.7% [P6]. A majority of weaker judges could therefore be _more_ length-biased than one strong judge. Length-controlled AlpacaEval removes the bias by regression, predicting the judge's preference with the length difference as a covariate and reading it at zero difference. That raised its Spearman correlation with Chatbot Arena from 0.94 to 0.98 [P8]. The regression applies to any judge or panel. |

## 2. Pairwise against absolute (pass/fail or score)

**Fact.**

- **Agreement.** GPT-4's single-answer grading and pairwise grading agreed 97% of the time with ties excluded, 70% with ties [P6]. MT-Bench's often-quoted figure of "85% agreement with humans, above the 81% between humans" also excludes ties. With ties, it is 66% against 63% [P6]. The base note's "over 80%" [base 24] is the figure without ties.
- **Robustness.** Distractors flipped pairwise preferences in about 35% of cases, against about 9% for absolute scores [P7]:

  | Distractor    | Pairwise flips | Absolute flips |
  | ------------- | -------------- | -------------- |
  | Assertiveness | 35.5%          | 9.0%           |
  | Prolixity     | 35.2%          | 9.25%          |
  | Sycophancy    | 34.9%          | 9.7%           |

  The authors say absolute scoring "provides a more reliable measure by design" for correctness and instruction-following, and that binary preferences exaggerate small gaps.

- **Ties.** On pairs of equal quality, absolute scoring gave ties 85–93% of the time and pairwise 2–7% [P7]. A forced pairwise choice therefore manufactures preferences between Trials of equal quality.
- **Position bias and quality gap.** Position consistency rises with the gap in quality between the two answers [P5]. Across judges it ran from 0.57 (Claude-3-Haiku) to 0.82–0.83 (GPT-4, Claude-3.5-Sonnet) on MT-Bench and DevBench [P5]. Under MT-Bench's default prompt, GPT-4 was consistent only 65% of the time [P6].

**Where this disagrees with the base note.** The base note's §3 says to prefer pass/fail or pairwise grading, and quotes Dibia [base 37] that pairwise is "often more reliable". The newer evidence [P7] favours absolute pass/fail against a written rubric for Workflow Outputs that have a right answer. It favours pairwise only for open-ended quality, where an absolute score saturates.

## 3. Controlling position bias

**Fact.** Judge each pair twice with the order swapped. Declare a winner only if the same answer wins in both orders; otherwise record a tie [P6]. Shi et al. also count inconsistent pairs as ties [P5]. Wang et al.'s Balanced Position Calibration averages the scores over both orders [base 25].

If the judge exposes logits, Tripathi et al. sum the probabilities of A, B and tie across both orders [P7]. Subscription Providers expose no logits, so that option is closed to Telemachus (Recommendation, from the base note's account of ADR 0006).

**Repetition is cheap insurance but adds little.** Capable judges repeat their own choice on the same input more than 95% of the time [P5]. Running a judge several times on one pair reduces little noise. Swapping the order matters more.

## 4. From pairwise preferences to a Verdict with a confidence interval

The sources give the pieces: the conservative tie rule [P6], clustering on the item [base 1], Bradley–Terry with sandwich errors for many models [P4], and the small-sample warnings in [P12]. No source I found gives a procedure for two Workflow Versions with K Trials per side per Benchmark Case. The procedure below is my **Recommendation**, built from those pieces.

**Setup.** N Benchmark Cases. Baseline A and candidate B each run K Trials per Case.

1. **Pairing.** On each Case, pair Trial k of A with Trial k of B in random order, giving K pairs. Trials are independent, so any pairing is valid. Judging all K² cross pairs uses every combination but costs K² × 2 judge calls per Case. Its pairs share Trials, which is harmless only because the analysis clusters on the Case.
2. **One pair, one judge.** Judge both orders. Score o = +1 if B wins both orders, −1 if A wins both, and 0 if the orders split or the judge says tie [P6].
3. **One pair, a panel.** Average the members' o into a score in [−1, 1]; don't take a majority, which discards information. Record each member's o, so that n_eff and disagreement can be computed afterwards [P2].
4. **Per Case.** d_i = mean of o over the Case's pairs. The win rate is w_i = (1 + d_i)/2.
5. **Across Cases.** Use the base note's paired machinery unchanged: d̄ = mean(d_i), SE = sd(d)/√N, and a t-interval with N−1 degrees of freedom. As the check, use the exact sign-flip permutation test on the d_i. **Do not use a bootstrap at this size.** Arawjo [P12] found bootstrap intervals "overconfident nearly everywhere" at N < 100, and on paired binary data "none reached nominal coverage even at N=100". This disagrees with the base note's §2.2, which offers a bootstrap over Benchmark Cases as an alternative check. For a single paired binary outcome per Case (K = 1, pass/fail), [P12] prefers the Bonett–Price interval.
6. **Verdict.** Map the interval of d̄ to the base note's Verdict table. A Margin m in success-rate points has no direct counterpart on the scale of d. Set the Margin on the preference scale itself, for example "B preferred in at least 60% of pairs", which is d̄ > 0.2.

**Limits of a pairwise Verdict.**

- It says B is _preferred_, not that B _passes_. It gives no pass@1 or pass^k, and it cannot be compared between Benchmark Runs that had different baselines.
- Ties and order splits pull d toward 0, so a pairwise Benchmark Run needs more Cases than the base note's power table suggests (unverified by how much; measure sd(d) on a first run).
- With more than two Workflow Versions, fit Bradley–Terry with sandwich (robust) standard errors, as Chatbot Arena does. It found these intervals tighter than the bootstrap at large samples, and used a simultaneous χ² interval for rankings [P4].

## 5. Calibrating a judge or panel against human labels

**Which statistic (Fact).**

- Percent agreement barely separates judges. Thakur et al. [P17] recommend **Scott's π**, which is chance-corrected, alongside percent agreement and a qualitative read. They dropped Cohen's κ for theoretical reasons (their App. B). Judges above 90% agreement still differed by more than 10 points in the scores they assigned.
- The best judges reached π ≈ 0.87–0.88 against a human-to-human π of 0.96 [P17].
- Judges were **lenient**: the probability of defaulting to "correct" was 0.69–0.90 [P17]. In a 2026 medical study, judges credited 66–84% of items against a clinician's 52% [P11].
- PoLL reports Cohen's κ [P1].
- **High agreement does not certify a judge** [P12]. On Likert data, the false-positive risk of tests run on raw judge scores was worst at quadratic-weighted κ or ICC of 0.80–0.90. Pearson and Spearman correlations miss a systematic offset. Fact; the mechanism is only partly stated in the paper.
- A judge agrees with experts mainly on questions it can answer itself. Expert-written reference answers largely fix this [P18].

**How many labels.**

- No primary source gives a sample size.
- [P12] reports no statistics below N = 15, and its worked example uses 25 human labels out of 80 items.
- Computed from the large-sample standard error of κ, SE ≈ √(p_o(1−p_o)/n)/(1−p_e), an approximation:

  | Human labels n | 95% half-width of agreement (p_o = 0.85) | κ = 0.70 (p_e = 0.5, balanced) | κ = 0.53 (p_e = 0.68, 80/20 classes) |
  | -------------- | ---------------------------------------- | ------------------------------ | ------------------------------------ |
  | 30             | ±0.13                                    | ±0.26                          | ±0.40                                |
  | 50             | ±0.10                                    | ±0.20                          | ±0.31                                |
  | 100            | ±0.07                                    | ±0.14                          | ±0.22                                |
  | 200            | ±0.05                                    | ±0.10                          | ±0.16                                |

  With the base note's 30–50 labels, a judge measured at κ = 0.7 could truly be anywhere from about 0.5 to 0.9. That is enough to throw out a bad judge, not to accept a good one with confidence, especially when most Trials pass.

**Using the labels in the estimate, not only to gate the judge (Fact).** Prediction-powered inference combines a few human labels with many judge labels:

- **Estimator.** The judge's mean over all items, plus the mean (human − λ·judge) correction over the labelled items [P19].
- **Properties.** It is unbiased, and with the best λ it is never worse asymptotically than using the human labels alone.
- **Pairwise data.** It covers Bradley–Terry [P19].
- **Gains.** The effective human sample size rose by about 50% with GPT-4 labels, and by 20–35% for pairwise LLM comparisons [P19].
- **When it pays.** [P12] says it is worth it when ρ² ≥ 0.4 between judge and human, and the judge is too poor to use below 0.2. PPI performs poorly with very few labels, and [P12]'s tool cannot yet combine PPI with repeated Trials per item.

**Selective judging (Fact).** "Trust or Escalate" [P15] has the judge abstain when its confidence is low, and cascades from cheap to strong judges. On a Chatbot Arena subset it guaranteed more than 80% agreement with humans while covering about 80% of the items.

## 6. Self-preference when the judge and the judged system share a model

**Fact.**

- **Own outputs.** GPT-4 favoured itself by about 10 points of win rate and Claude-v1 by about 25, both against human judgements; the authors called the data too limited to conclude [P6].
- **Recognition.** Self-recognition goes with self-preference [base 26].
- **Familiar text.** Judges favour low-perplexity text whether or not they wrote it [P9], so a judge can favour a Workflow Version that merely _sounds_ like its own model.
- **Some of it is earned.** Stronger models prefer themselves more, and much of that preference matches real quality. The _harmful_ part is on items where the judge's own model was wrong, and generating a long chain of thought before judging reduced it [P20].
- **Lineage.** "Preference leakage": a judge favours models that are the same model, inherit from it (distilled or fine-tuned on its outputs), or belong to the same family. The authors call it harder to detect than other judge biases [P10].
- **Provider.** In a 2026 medical evaluation, judges favoured models from their own provider after adjusting for leniency (p = 0.04, about +0.10 on a probability scale for GPT-5.5), enough to change which model looked best [P11]. Single author, small study.
- **Similarity.** This generalises to models that are merely similar [P3].

**What it means for a Benchmark Run (Recommendation).**

- When A and B use the same Model Profiles, self-preference affects both sides and largely cancels in d_i.
- It does not cancel when **the change under test is a Model Profile**. If B moves a Step to the judge's own model family, the judge favours B whatever B's quality. The base note's "use a different model from the one graded" [base 28] is too weak for that case. Exclude every provider and family that appears in _either_ Workflow Version's Model Profiles from the judging panel, or report the Verdict with and without the same-provider judges, as [P11] effectively did.

## 7. How to build it: recommendations for Telemachus

All of this section is **Recommendation**.

1. **Deterministic Graders first; an LLM judge only for Output Fields that tests can't check** (unchanged from the base note).
2. **Default to one strong judge, not a panel.** Choose it by measured agreement on your own labels (5.3), not by brand. Use a panel only when (a) the judges are cheap and the panel's measured n_eff/k is at least about 0.5 [P2], or (b) the Workflow Versions under test use the strongest judge's family.
3. **If you use a panel:**
   - Use **3 to 5** judges from different providers. Past 5, the gain was about 0.2 effective votes [P2].
   - Give the members **different rubric roles** (correctness, regression, scope), not identical prompts [P13]. This is an extrapolation from a single-model debate setting.
   - Aggregate with a **majority** for pass/fail, using an odd panel, and the **mean** for scores and pairwise o.
   - Use **unanimity** only for a "pass" that gates something risky. Judges are lenient [P17][P11], so requiring all to agree on "pass" counters leniency at the cost of false fails. I found no source that tests unanimity.
   - Record every member's vote, report n_eff and the rate of split votes, and send **split items** to a deterministic check or a human [P15][P16].
4. **Use pass/fail against a written rubric, with a reference answer where one exists** [P7][P18]. Use pairwise only for open-ended quality. Then judge both orders, count a split as a tie, and analyse as in §4.
5. **Calibrate in two stages.**
   1. Screen on about 30–50 human labels to reject a judge.
   2. Accept it only after about 100–200 labels, stratified so that fails are well represented. Report Scott's π (or Cohen's κ) with its interval and percent agreement, and compare it with two humans' agreement on a subset.

   Re-calibrate when the judge's Model Profile changes. For small N, consider PPI-corrected estimates over raw judge scores [P12][P19].

6. **Pin the judge.** Keep the judge's Model Profile, rubric and prompt fixed across A and B and across Benchmark Runs that will be compared. Use a judge provider and family that neither Workflow Version uses (§6).
7. **Replace the bootstrap check with the sign-flip permutation test** at the base note's typical N of 10–30 Benchmark Cases [P12].

## Where this note disagrees with the base note

| Base note says                                                          | New evidence                                                                                                                                                                                    |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Prefer pass/fail or pairwise; pairwise "often more reliable" (§3, [37]) | Pairwise flips about 4 times as often under distractors, and absolute grading is preferred for correctness [P7]. Single-answer and pairwise GPT-4 grades agree 97% when ties are excluded [P6]. |
| Strong judges agree with humans over 80%, like humans ([24])            | Only when ties are excluded. With ties: 66% against 63% [P6]. Percent agreement is a weak statistic; use a chance-corrected one [P17].                                                          |
| Calibrate on about 30–50 human labels                                   | The interval on κ at n = 50 is about ±0.2 (Computed). Enough to screen a judge, not to accept it.                                                                                               |
| Use a different model from the one graded ([28])                        | Exclude the same provider, family and lineage [P10][P11][P3], and every model in _both_ Workflow Versions.                                                                                      |
| Bootstrap over Cases as an alternative check (§2.2)                     | Bootstrap intervals undercover at N < 100 [P12]. Keep the sign-flip permutation test.                                                                                                           |

## What I could not verify

- **Preprint status.** Kohli [P2], Shu [P16], Afrasyab [P11] and Arawjo [P12] are 2026 single-author arXiv preprints and are not peer reviewed. I read [P2]'s HTML in full up to the limitations, and only the abstracts of [P16] and [P11]. For [P12] I read about the first 40%; the CI decision tree (its Fig. 2a) is an image I could not read.
- **Pages I read only as abstracts.** For [P3], [P9], [P10], [P14], [P15], [P18] and [P20] I read only the abstract, so no effect sizes from them are given here. I did not read CALM (Ye et al., arXiv:2410.02736), which quantifies 12 judge biases, beyond its abstract.
- **Panels and specific biases.** I found no primary source measuring a panel's position or length bias, or testing unanimity as an aggregation rule.
- **No study on agentic Output.** I found no study of panels on agentic or code-review Output; [P2] says it did not test them.
- **The κ standard error** in §5 is the simple large-sample approximation, not an exact interval. I did not read Donner-style sample-size methods for κ.
- **The §4 procedure is mine.** No source I found treats paired pairwise judging with K Trials per side.
- **How much power ties cost** a pairwise Benchmark Run was not computed.
- **Author lists and years.** For P3, P5, P9, P10, P13, P14, P17, P18 and P20 they are from memory, not checked on the page. The arXiv IDs and titles were checked.

## Sources

- P1. P. Verga et al., "Replacing Judges with Juries: Evaluating LLM Generations with a Panel of Diverse Models" (PoLL), arXiv:2404.18796, 2024. <https://arxiv.org/abs/2404.18796> (HTML read: <https://arxiv.org/html/2404.18796>)
- P2. G. Kohli, "Nine Judges, Two Effective Votes: Correlated Errors Undermine LLM Evaluation Panels", arXiv:2605.29800, May 2026. <https://arxiv.org/abs/2605.29800> (HTML read: <https://arxiv.org/html/2605.29800v1>)
- P3. S. Goel et al., "Great Models Think Alike and this Undermines AI Oversight" (CAPA), arXiv:2502.04313, 2025. <https://arxiv.org/abs/2502.04313>
- P4. W.-L. Chiang et al., "Chatbot Arena: An Open Platform for Evaluating LLMs by Human Preference", arXiv:2403.04132, 2024. <https://arxiv.org/html/2403.04132>
- P5. L. Shi et al., "Judging the Judges: A Systematic Study of Position Bias in LLM-as-a-Judge", arXiv:2406.07791. <https://arxiv.org/html/2406.07791>
- P6. L. Zheng et al., "Judging LLM-as-a-Judge with MT-Bench and Chatbot Arena", arXiv:2306.05685 (the base note's [24]; re-read for the figures here). <https://arxiv.org/html/2306.05685>
- P7. T. Tripathi, M. Wadhwa, G. Durrett, S. Niekum, "Pairwise or Pointwise? Evaluating Feedback Protocols for Bias in LLM-Based Evaluation", COLM 2025, arXiv:2504.14716. <https://arxiv.org/html/2504.14716>
- P8. Y. Dubois et al., "Length-Controlled AlpacaEval: A Simple Way to Debias Automatic Evaluators", arXiv:2404.04475, 2024. <https://arxiv.org/abs/2404.04475>
- P9. K. Wataoka, T. Takahashi, R. Ri, "Self-Preference Bias in LLM-as-a-Judge", arXiv:2410.21819, 2024. <https://arxiv.org/abs/2410.21819>
- P10. D. Li et al., "Preference Leakage: A Contamination Problem in LLM-as-a-judge", arXiv:2502.01534, 2025. <https://arxiv.org/abs/2502.01534>
- P11. K. Afrasyab, "Evaluating medical AI under missing information: same-provider judges and human raters change apparent safety", arXiv:2607.18828, July 2026. <https://arxiv.org/abs/2607.18828>
- P12. I. Arawjo, "How to Run Statistics over LLM Judges and Trust the Results: Calibrated Inference for Small-Sample AI Evaluation with evalstats", arXiv:2609.35815, Sept 2026. <https://arxiv.org/html/2609.35815>
- P13. C.-M. Chan et al., "ChatEval: Towards Better LLM-based Evaluators through Multi-Agent Debate", arXiv:2308.07201, 2023. <https://arxiv.org/html/2308.07201v1>
- P14. J. Zhao et al., "Language Model Council: Democratically Benchmarking Foundation Models on Highly Subjective Tasks", arXiv:2406.08598, 2024. <https://arxiv.org/abs/2406.08598>
- P15. J. Jung, F. Brahman, Y. Choi, "Trust or Escalate: LLM Judges with Provable Guarantees for Human Agreement", arXiv:2407.18370, 2024. <https://arxiv.org/abs/2407.18370>
- P16. Y. Shu, "Blind to the Pivotal Vote: Aggregate Independence Metrics Miss Where Verification Actually Helps", arXiv:2608.06940, Aug 2026. <https://arxiv.org/abs/2608.06940>
- P17. A. S. Thakur et al., "Judging the Judges: Evaluating Alignment and Vulnerabilities in LLMs-as-Judges", arXiv:2406.12624. <https://arxiv.org/html/2406.12624>
- P18. M. Krumdick et al., "No Free Labels: Limitations of LLM-as-a-Judge Without Human Grounding", arXiv:2503.05061, 2025. <https://arxiv.org/abs/2503.05061>
- P19. P. Boyeau, A. N. Angelopoulos, N. Yosef, J. Malik, M. I. Jordan, "AutoEval Done Right: Using Synthetic Data for Model Evaluation", arXiv:2403.07008, 2024. <https://arxiv.org/html/2403.07008>
- P20. W. Chen et al., "Do LLM Evaluators Prefer Themselves for a Reason?", arXiv:2504.03846, 2025. <https://arxiv.org/abs/2504.03846>
- Also used: Anthropic Engineering, "Demystifying evals for AI agents" (the base note's [2]). It lists "multi-judge consensus" and "pairwise comparison" as methods without evaluating them, and advises one isolated judge per rubric dimension and letting the judge answer "Unknown". <https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents>
