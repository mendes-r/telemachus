# 06: A Step in this Run

**What to build:** Spec "Run, Step selected" (except the skill and Tool markings) and "A Step being redone" under "Step box and graph". Read [docs/specs/0003-run-mode-anatomy.md](../../../docs/specs/0003-run-mode-anatomy.md), including Scope, Testing and Out of Scope; GLOSSARY.md fixes the words.

**Blocked by:** 02, 03

**Status:** ready-for-agent

- [ ] Name, status, Visit chooser (latest first) when more than one
- [ ] Output or error; live model text while running
- [ ] Anatomy: model and instruction, skills and Tools, read-only
- [ ] Closed sections Attempts (rejected Output and reason), Tool calls, Model text, Cost and time, Evals; all scoped to the chosen Visit
- [ ] Unvisited Step shows anatomy and 'Not visited'; with no Run a selected Step shows anatomy read-only
- [ ] A Step being redone after a rejection reads as running
- [ ] Smoke test selects a Step and a Visit
