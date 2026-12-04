# 05: Performance page

**What to build:** Spec "Layout: Performance" and "Performance". Read [docs/specs/0003-run-mode-anatomy.md](../../../docs/specs/0003-run-mode-anatomy.md), including Scope, Testing and Out of Scope; GLOSSARY.md fixes the words.

**Blocked by:** 03

**Status:** resolved

- [x] Performance swaps the canvas for a full-width page with the current tables
- [x] Keyboard reachable; smoke test opens it

## Comments

- The Performance page is a labelled section over the full window: the panel and the "Run actions" bar are hidden by CSS (`.dock-layout.on-performance`), not unmounted, so panel state and a typed comment survive the visit. Esc does nothing to the hidden panel.
- The page keeps the top-left controls; the Performance button toggles back, and choosing a Workflow, a Run or New Run also leaves it.
- The tables themselves are unchanged apart from being full width.
