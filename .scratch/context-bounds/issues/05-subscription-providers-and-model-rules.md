# 05: Subscription Providers and model rules in a Context Bound

**What to build:** **Context Bounds** work on Claude Code and Copilot as well as on API Providers, and the Designer is told what mixing models costs:

- Claude Code and Copilot Steps in a bound start from the stored transcript, replayed into a new session.
- A bound whose Steps use different **Providers** fails validation, because one host's transcript can't be replayed faithfully into another.
- A Step whose model differs from that of a Step leading to it inside the bound gets a warning in Builder mode: "Different model from the previous Step in this Context Bound: it re-reads the whole context." Its model receives the full transcript. No warning is shown when the Provider and model match.

See the spec (`../spec.md`) and ADR 0010.

**Blocked by:** 01 (Tracer bullet)

**Status:** ready-for-agent

- [ ] Through the engine with the fake Claude Code and Copilot hosts: B's session starts with A's transcript and the start-of-Step message.
- [ ] Validation refuses a bound that mixes Providers, with a message naming the bound and the Providers.
- [ ] Validation warns on a model change inside a bound and stays quiet when the Provider and model match. The warning is shown on the Step in Builder mode.
- [ ] The README's Providers section is checked and updated if it describes what a Step receives.
- [ ] `npm run check` passes. The opt-in smoke tests are not run unless the user asks.
