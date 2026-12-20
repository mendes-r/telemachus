# 06: Run mode: warn before deleting a waiting Reference Run, and correct the Guide about Start as Reference Run

**What to build:**
- **Delete warning.** Deleting from **Run history** a Reference Run that is still waiting (not yet frozen or discarded) warns that it will be lost as a **Benchmark Case**. Frozen and discarded Reference Runs, and ordinary Runs, get the ordinary confirmation. The engine is unchanged.
- **Guide fix.** The Guide's know-how says **Start as Reference Run** is beside the start button for every Workflow, as the code already does, not only for Workflows without **Run Inputs**.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] UI render test: the warning appears only for a waiting Reference Run
- [ ] UI render test: frozen and discarded Reference Runs, and ordinary Runs, get the ordinary confirmation
- [ ] The Guide's know-how sentence about Start as Reference Run matches the code, and its test passes
- [ ] `npm run check` passes
