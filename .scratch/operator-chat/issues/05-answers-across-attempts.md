# 05: Answers are given back to later attempts of the same visit

**What to build:** Today a new attempt of a **Step** starts with nothing but its feedback. After a Resume from a subscription limit, a failed **Guard** or a rejection, the **Operator** would be asked the same **Operator Questions** again, possibly hours later.

Answers are kept in graph state per **Step**, like `feedback`, so they survive a pause and a restart. A new attempt within the same visit gets them in its opening message ("Earlier in this Step, you asked the Operator and were told: ..."). A new visit, when a loop brings the **Run** back through a Transition, starts with none, just as its attempts and totals start fresh. Answers still never reach later **Steps** or an **Eval**.

Resume still counts no attempt.

**Blocked by:** 02

**Status:** resolved

- [x] After a subscription-limit pause and Resume, the re-run **Step** receives the answers given before the limit, and the fake host shows it doesn't need to ask again.
- [x] After a failed output-schema **Guard**, and after an approval rejection, the new attempt receives the earlier answers alongside its feedback.
- [x] A loop back into the **Step** starts a visit with no answers.
- [x] Answers survive a restart while the **Run** is paused (checkpoint test).
- [x] Later **Steps** and **Evals** never receive them (tests on the upstream context and the judge's input).
