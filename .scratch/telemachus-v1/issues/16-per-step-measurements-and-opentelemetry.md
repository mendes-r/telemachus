# 16: Per-Step measurements and OpenTelemetry

**What to build:** For every Step, and summed for every Run, Telemachus records tokens, cost, latency and number of attempts in the Run store, and shows them in the Run view. Runs also emit OpenTelemetry GenAI spans. The Designer can configure a Langfuse endpoint; with none configured, everything still works locally.

**Blocked by:** 04: Run a one-Step Workflow

**Status:** resolved

- [x] Tokens, cost, latency and attempts are stored per Step and per Run
- [x] The Run view shows these figures
- [x] OTel GenAI spans are emitted for Runs, Steps, model calls and tool calls
- [x] A Langfuse endpoint can be configured, with credentials from the environment
- [x] With no backend configured, Runs and measurements work unchanged
- [x] Engine tests assert the recorded figures using the scripted fake model's reported usage

## Comments

Implemented and merged on `integration/telemachus-v1`; code review fixes in `fix/code-review`.
