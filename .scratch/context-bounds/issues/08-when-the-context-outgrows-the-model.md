# 08: When a Context Bound outgrows the model

**What to build:** A long **Context Bound** can exceed the model's context window. A **Provider** that compacts its own context, such as Claude Code, may do so, and each compaction is recorded in the Run and shown in the **Run panel**, so the Operator knows the model lost detail. A Provider that can't compact fails the Run with a reason that names the bound and the Step. See the spec (`../spec.md`) and ADR 0010.

**Blocked by:** 05 (Subscription Providers and model rules), 07 (Run mode and measurement)

**Status:** ready-for-agent

- [ ] Hosts report compaction as an event, and the engine records it in the Run record against the Step.
- [ ] The Run panel shows each compaction.
- [ ] Through the engine: a context overflow on a Provider that can't compact fails the Run with a reason naming the bound and the Step.
- [ ] `npm run check` passes.
