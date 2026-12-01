# 17: Evals

**What to build:** A Step can declare Evals, including a model acting as judge with a rubric. Evals run after the Step completes and record scores with the Run, which are shown in the Run view and exported as telemetry. Evals never influence which Transition a Run takes.

**Blocked by:** 16: Per-Step measurements and OpenTelemetry

**Status:** ready-for-agent

- [ ] Steps can declare one or more Evals, including an LLM judge with a rubric and judge model
- [ ] Scores are recorded per Step and shown in the Run view
- [ ] Scores are emitted as telemetry
- [ ] A Run takes the same path whatever the Eval scores are
- [ ] An Eval that fails to run is recorded as an error and doesn't fail the Run
