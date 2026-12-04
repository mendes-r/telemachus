# 08: Transitions and Step box

**What to build:** Spec "Run, Transition selected" and "Step box and graph". Read [docs/specs/0003-run-mode-anatomy.md](../../../docs/specs/0003-run-mode-anatomy.md), including Scope, Testing and Out of Scope; GLOSSARY.md fixes the words.

**Blocked by:** 03

**Status:** resolved

- [x] Transitions selectable and keyboard reachable in Run mode; panel shows Guard, approvals, rejections with comments, schema failures
- [x] Step box shows status and 'N Visits' when more than one
- [x] Transition labels shortened to 'approval' / 'schema' in both modes, full wording on hover and for screen readers
- [x] Smoke test selects a Transition

## Comments

- `approval-requested` and `approval-decided` events now carry `to`, the target of the Guard's Transition. On older Runs a decision goes to the Step's only approval Guard; with several, each of them shows it, marked "Transition not recorded".
- `attempt-failed` is unchanged: the schema check is of the Step's Output, so each schema-guarded Transition from the Step shows the failures and says which others share the check. Bad-`next` errors are left out, matched by their wording (`ui/run/transition-history.ts`).
- `RunSelection` is now a Step (`StepSelection`) or `{ transition: { from, to } }`. With no Run, a selected Transition shows its Guard.
- The Visit count is the number of `step-started` events, so it is short where the engine starts no new Visit (a loop back to a Step that left by an ungated Transition while also having a gated one).
