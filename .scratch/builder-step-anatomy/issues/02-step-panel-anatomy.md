# 02: The Step panel shows the body, then folded sections

**What to build:** Spec section "Step panel". Skills and Tools keep their current controls, placed between the body and the sections; ticket 03 replaces them. Read [docs/specs/0002-builder-step-anatomy.md](../../../docs/specs/0002-builder-step-anatomy.md), including Scope, Testing and Out of Scope; GLOSSARY.md fixes the words.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] Body first: Name (the Step id), model (provider and name), instruction; then Skills, then Tools
- [ ] Closed sections Output, Reads, Limits, Evals, each with a one-line summary of its value
- [ ] A section with a validation problem opens itself
- [ ] A new Step has an empty instruction, reported as a validation problem
- [ ] Plain field labels; explanatory paragraphs removed (spec "Words")
