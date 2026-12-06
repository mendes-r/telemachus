# 09: The Provider picker lists what Telemachus supports and says how each is reached

**What to build:** In the Step panel and the Eval editor, the **Provider** picker shows the **Providers** Telemachus supports, each labelled with its kind, so a user can tell an **API Provider** from a **Subscription Provider** at a glance (`openai · API`, `claude-code · subscription (SDK)`). A **Provider** that can't be used yet (no key in the **Workspace**, not signed in) is listed but greyed out with the reason beside it, and can't be newly chosen. A **Step** that already names one keeps showing it, flagged.

The server answers with every **Provider**'s label, kind and state in one request, replacing the per-**Provider** model endpoint. The editor loads it when it opens and when the window regains focus, so signing in or adding a key elsewhere shows up without a restart. A refresh button sits beside the picker. The server caches each answer for about 30 seconds so several panels don't repeat the same checks. The existing subscription model picker keeps working from the same answer. Keys are only read on the server.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] One endpoint returns each supported **Provider**'s label, kind, state (usable, or why not) and, for subscription **Providers**, models. `/api/providers/:provider/models` is gone.
- [ ] The picker never offers a **Provider** Telemachus doesn't support, and labels each with its kind. The label comes from the server, so a new **Provider** needs no UI change.
- [ ] An unusable **Provider** is greyed out with its reason and can't be newly chosen; a **Step** already naming one still shows it, flagged.
- [ ] The list refreshes on editor open, on window focus and from the refresh button; the server caches for about 30 seconds.
- [ ] The Eval editor's Judge model uses the same picker.
- [ ] Tests cover the endpoint (usable, missing key, signed out) and the picker states. The e2e smoke test still picks a subscription model from a fake list.
- [ ] README's Providers section matches, and the glossary terms are used in the UI text.
