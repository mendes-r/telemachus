# 08: Skills in Steps

**What to build:** A Step declares Required Skills and Available Skills by name from the Inventory. Required Skills are loaded into the Step's context before it begins. Available Skills are listed to the model and can be loaded on demand. Skills the Step doesn't declare can't be loaded at all, even if they exist in the Workspace. The Run view shows which skills were loaded in each Step.

**Blocked by:** 02: Skills in the Inventory; 04: Run a one-Step Workflow

**Status:** ready-for-agent

- [ ] Required Skills are in the Step's context before its first model call
- [ ] The model is told only about the Step's Available Skills and can load each of them
- [ ] Attempts to load an undeclared skill are refused
- [ ] The Run view shows which skills each Step loaded
- [ ] Engine tests script a model that tries to load undeclared skills
