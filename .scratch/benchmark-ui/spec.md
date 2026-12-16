# Benchmark UI: measure a Setup, compare later

Read first: [GLOSSARY.md](../../GLOSSARY.md) (**Setup**, **Benchmark Run**, **Comparison**, **Verdict**, **Benchmark mode**) and [ADR 0018](../../docs/adr/0018-benchmark-runs-measure-a-setup-by-content-hash.md). Tickets are in `issues/`.

## Problem

Benchmark mode is confusing and does not match the other modes. It has no Workflow name or canvas, it shares Builder's palette, it sits after Run in the toggle, and starting a **Benchmark Run** is one long form that makes the Designer pick two committed **Workflow Versions**. A Designer who keeps tweaking a Workflow can hardly commit before every measurement.

## What changes

**Model.** A **Benchmark Run** measures one **Setup** (Workflow file, declared skills, named **Model Profiles**, as the working copy has them when it starts, identified by a content hash, stored whole). A **Comparison** of two stored **Benchmark Runs** of the same **Benchmark** is made later and gives the **Verdict**, with **Margin** and **Guardrails** chosen then and stored with it. It pairs only **Benchmark Cases** and **Graders** whose hashes match on both sides, lists the rest as excluded, and says can't tell when too few pairs remain. Results are kept outside the Workflow file (ADR 0018). Old two-sided records stay readable as legacy **Comparisons**.

**Shell.** The toggle is Builder, Benchmark, Run. Benchmark mode has its own palette: GitHub dark dimmed with a purple accent, contrast checked to WCAG AA. One Workflow selection is held in `App` and shared by all modes, with the same Workflows band as Run mode. The per-side Workflow dropdowns go. Benchmark mode opens with no Workflow open and says to open one in Builder mode.

**Main window.**
- Idle or measuring: the read-only canvas of the open Workflow, drafts included, with its name top left as in Run mode.
- A **Benchmark Run** report open: the report is the main view, with a header naming the **Setup**.
- A **Comparison** open: the report is the main view, with a Show Workflows toggle that splits the canvas into the two stored **Setups**, highlights changed **Steps** for two **Setups** of the same **Workflow**, and synchronizes pan and zoom.

**Dock bands.** Workflows, Benchmarks (authoring, unchanged), Benchmark Runs (the open Workflow's, newest first, tagged draft when the **Setup** matches no commit) and Comparisons. The ActionBar has Measure and Compare buttons.

**Measure wizard.** A bottom sheet in three steps: Benchmark, Effort (**Trials** per case, budget, **Judge Panel** check and calibration collection collapsed), Review (summary, cost estimate, a note when the **Setup** has uncommitted changes).

**Compare sheet.** A short sheet: baseline and candidate picked from the open Workflow's **Benchmark Runs** of the same **Benchmark**, a switch to include other Workflows' results, an Advanced fold for **Margin** and **Guardrails**. Ticking two runs in the band is a shortcut; the newest and the previous are preselected.

## Out of scope

- Authoring a **Benchmark** and its **Cases**: it stays as it is. Treat it as a follow-up if it is also confusing.
- Converting old two-sided records.
- Changes to Run mode or Performance.

## Also required (AGENTS.md)

Update `README.md` and `src/engine/shipped/guide-know-how.md` with the new flow, add any new `##` section to `SECTIONS` in `test/ui/guide-know-how.test.ts`, and pass `npm run check` and `npm run test:e2e`. Do not run the smoke tests. Delete `.scratch/benchmark-ui/` when the last ticket is resolved.
