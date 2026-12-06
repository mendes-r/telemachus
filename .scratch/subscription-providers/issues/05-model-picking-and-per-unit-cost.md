# 05: Choosing a Provider's model, and cost per unit

**What to build:** The UI side of subscription **Providers**.

**Choosing a model.** In the Step panel and the Eval editor, picking `claude-code` or `copilot` offers the models that **Provider** reports: Claude Code's supported models, and Copilot's `listModels()`. A free-text entry stays for models a **Provider** adds later. If the **Provider** isn't signed in, the list is empty and the panel says how to sign in, matching the validation problem from tickets 03 and 04.

**Cost per unit.** A **Run** or **Workflow Version** can mix **Providers**, and their costs can't be added together:

- real USD from API **Providers**;
- Claude Code's *estimated* USD;
- Copilot's AI credits.

Wherever cost is shown (Step, **Run** total, per-version mean), it is shown per unit, leaving out units that are zero, for example `$0.42 · ~$1.10 est. · 37 credits`. Nothing is converted or added across units.

**Blocked by:** 03, 04

**Status:** resolved

- [x] The server exposes each subscription **Provider**'s model list and sign-in state, and the picker uses them with a free-text fallback.
- [x] Measure totals and per-version means keep USD, estimated USD and credits separate, in the engine as well as the UI.
- [x] The Performance screen and the Run view show cost per unit, with zero units left out. The estimate is visibly marked.
- [x] UI tests cover formatting for a single unit, mixed units, and all zero. A **Run** record from before this change still reads, with USD only.
- [x] The e2e smoke test picks a subscription **Provider**'s model with a fake model list.
