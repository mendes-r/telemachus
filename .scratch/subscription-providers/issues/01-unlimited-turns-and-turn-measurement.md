# 01: Unlimited Turns, and Turns as a measurement

**What to build:** A **Designer** can't always tell how many **Turns** a **Step** needs, so a **Step** may now have no Turn limit, and the Turns each **Step** took are measured like tokens and attempts.

- `maxTurns` accepts a whole number of 1 or more, or `unlimited`. New **Steps** still default to 25, and existing **Workflows** are unchanged. The YAML file holds `maxTurns: unlimited` explicitly. Leaving the field out still means 25.
- The Step panel in Builder mode gets an "Unlimited" toggle beside the number.
- Each **Step**'s Measure gains `turns`: summed across its attempts, like tokens; reset when a loop brings the **Run** back to the **Step**; shown per **Step**, as a **Run** total, and as the mean per **Workflow Version** on the Performance screen.
- Each **Step**'s trace span records its Turns.
- During a **Run**, the Run view shows the active **Step**'s live Turn count, so an **Operator** can spot a runaway unlimited **Step** and cancel the **Run**. Cancelling a running **Run** already exists.

See [ADR 0006](../../../docs/adr/0006-subscription-providers-run-only-the-model.md) for why Telemachus counts Turns itself on every **Provider**.

**Blocked by:** none

**Status:** resolved

- [x] The schema accepts `unlimited` and still rejects 0, fractions and non-numbers. `unlimited` round-trips through the YAML, and 25 is still left out of the file.
- [x] The Step panel toggles Unlimited, and the schema-coverage check and round-trip test cover it.
- [x] An engine test scripts a model that calls tools 100 times and then answers: the **Step** succeeds with `maxTurns: unlimited`. A **Step** with a number still fails at its limit.
- [x] A `turn` event (or an equivalent on the activity stream) gives the live count. The Run view reducer shows it for the active **Step**.
- [x] `Measure.turns` is recorded per **Step**, summed across attempts and reset on a loop revisit. It's in the **Run** total and the per-version mean, and older **Run** records without it read as 0.
- [x] The Performance screen shows Turns beside attempts on all three tables.
- [x] The Step span carries the Turn count as an attribute. The telemetry test covers it.

## Comments

An unlimited **Step** that loops forever spends real money on an API **Provider**, a premium request per Turn on Copilot, and quota on Claude. Cancel is the safety net, and that's why the live count matters.

Showing a **Step**'s past Turn counts in the Step panel as guidance was considered and declined.
