# 08: Skills in Steps

**What to build:** A Step declares Required Skills and Available Skills by name from the Inventory. Required Skills are loaded into the Step's context before it begins. Available Skills are listed to the model and can be loaded on demand. Skills the Step doesn't declare can't be loaded at all, even if they exist in the Workspace. The Run view shows which skills were loaded in each Step.

**Blocked by:** 02: Skills in the Inventory; 04: Run a one-Step Workflow

**Status:** resolved

- [x] Required Skills are in the Step's context before its first model call
- [x] The model is told only about the Step's Available Skills and can load each of them
- [x] Attempts to load an undeclared skill are refused
- [x] The Run view shows which skills each Step loaded
- [x] Engine tests script a model that tries to load undeclared skills

## Comments

Implemented and merged on `integration/telemachus-v1`; code review fixes in `fix/code-review`.
