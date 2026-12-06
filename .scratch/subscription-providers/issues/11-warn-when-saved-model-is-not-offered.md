# 11: Warn when a saved model isn't offered by its Provider

**What to build:** When a **Step**'s model, or an **Eval**'s Judge model, names something its **Provider** doesn't currently list (an old name, or a model the user's plan doesn't include), the panel shows a non-blocking "not offered by `<provider>`" warning. Saving and running stay allowed, as invalid **Workflows** are saved today. If the **Provider** itself can't be used, the warning names that instead of the model. It follows the live list, so it clears when the list changes.

**Blocked by:** 10

**Status:** ready-for-agent

- [ ] A model missing from the live list shows the warning on a **Step** and on a Judge model; one in the list shows nothing.
- [ ] An unusable **Provider** shows its reason, not a model warning. A **Provider** with no list (Azure) never warns about the name.
- [ ] The warning never blocks saving or starting a **Run**.
- [ ] UI tests cover listed, unlisted, unusable **Provider** and no-list cases.
