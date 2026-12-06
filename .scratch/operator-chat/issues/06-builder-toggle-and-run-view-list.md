# 06: Operator Questions in the Builder and the Run view replay

**What to build:** The **Designer** turns **Operator Questions** on for a **Step** from its details in Builder mode, next to Shell, rather than by editing the Workflow file. The Run view lists each **Step**'s **Operator Questions** with their answers and outcomes, filtered by the selected **Step** like the other details.

**Blocked by:** 02

**Status:** resolved

- [x] An "Operator Questions" control in the Step details sets and clears `questions`, and saving keeps the rest of the **Step** unchanged.
- [x] The Step details note that each answer costs a Turn, so a **Step** that asks a lot needs a higher or unlimited Turn limit.
- [x] The Run view shows a list of **Operator Questions** (question, answer, outcome, time waited) for finished and live **Runs**, filtered by the selected **Step**.
- [x] e2e tests cover the toggle and the list.
