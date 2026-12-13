# 01: Visit limit for loops

**What to build:** A cap on how many **Visits** a **Run** may make to a **Step**, so a loop whose deciding **Output Field** never takes its exit stops instead of running until the **Operator** stops it. Today only Turns per Step and attempts per Visit are limited.

Found while designing **Workflow Templates**: the Review loop has no cap. Needs its own design session first. Open questions include:

- set once per **Workflow** (like the Turn limit) or per **Step**;
- whether reaching it fails the **Run** or takes a named **Transition**;
- how it is measured and shown in **Run mode**.

**Status:** future
