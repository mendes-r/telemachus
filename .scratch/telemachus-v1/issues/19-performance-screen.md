# 19: Performance screen

**What to build:** In Run mode, the Performance screen shows cost, tokens, latency, attempts and Eval scores per Run and per Step, and compares them across Workflow Versions of a Workflow. Draft Runs are excluded from comparisons. It also shows how often each approval Guard was rejected. When Langfuse is configured, each Run and Step links to its full trace. The screen reads only from Telemachus's own Run store.

**Blocked by:** 12: Operator-approval Guard; 15: Workflow Versions and Draft Runs; 16: Per-Step measurements and OpenTelemetry; 17: Evals

**Status:** resolved

- [x] Figures are shown per Run and per Step
- [x] Workflow Versions of one Workflow can be compared side by side
- [x] Draft Runs are excluded from comparisons
- [x] Rejection rates are shown per approval Guard
- [x] Links to Langfuse traces appear only when Langfuse is configured
- [x] The screen works with no telemetry backend running

## Comments

Implemented and merged on `integration/telemachus-v1`; code review fixes in `fix/code-review`.
