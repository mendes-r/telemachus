# 04: A log of what went wrong, to improve the Workflow

**What to build:** A **PR** Step ended without opening a pull request, and nothing said why. The Operator needs to see what went wrong and what each **Step** actually did.

**Blocked by:** 03

**Status:** resolved

- [x] The Performance band lists the open Run's problems (failed and refused calls, failed Attempts, rejected Outputs, a pause or failure), each with its reason and, where there is one, a change to make in Builder mode.
- [x] It also lists every call each Step made, with its result, and the Step's Output, so work that was never attempted can be seen.
- [x] Asking for a Required Skill the Step already has is no longer recorded as a refused skill, and old records of it are not listed as problems.
