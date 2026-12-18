# 03: Simulated Operator, and no benchmark giveaways

**What to build:** A **Benchmark** setting names the **Simulated Operator**'s **Model Profile**. In a **Trial**, each **Operator Question** is sent to it, briefed with the case's task, and its reply comes back as an ordinary answered **Answer**. A failing **Simulated Operator** fails the **Trial** as an infrastructure failure, not as the **Workflow**'s. The "no Operator was available" outcome and every other benchmark word disappear from what a **Trial**'s model receives. The brief gains the **Reference Run**'s questions and **Answers** in ticket 05.

**Blocked by:** 02

**Status:** ready-for-agent

- [ ] The **Benchmark** settings form in **Benchmark mode** has a **Simulated Operator** **Model Profile**; a **Benchmark Run** is refused without one when a **Step** may ask
- [ ] In a **Trial**, a **Step** that asks gets the **Simulated Operator**'s reply as an answered **Answer**
- [ ] A **Simulated Operator** failure marks the **Trial** as an infrastructure failure
- [ ] Leaks audit test: across a **Trial** that asks a question, runs tools and has a tool call fail, nothing the scripted model received (system text, tool descriptions, tool results, error texts, paths) contains benchmark, trial, grader or judge vocabulary, `.telemachus/trials`, or the no-Operator text
- [ ] **Guards** of a **Trial** are still approved automatically, invisibly to its **Steps**
- [ ] `docs/benchmarks.md` and `guide-know-how.md` updated; `npm run check` passes
