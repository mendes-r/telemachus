# 08: "Host" in the code, "Provider" in the glossary

**What to build:** Make the code and the glossary use the same words. GLOSSARY.md defines **Provider** and says _Avoid_: Host, backend. The subscription work built its vocabulary on "host": `host.ts`, `HostAdapter`, `HostSession`, `hostFor`, `EngineOptions.hosts`, `chat-model-host.ts`, `claude-code-host.ts` and `copilot-host.ts`. ADR 0006 itself uses "host" for the SDK runtime a **Provider** reaches. `McpHost` already means something else in the same folder, and `runs.ts` calls it `host` as well.

**Blocked by:** none

**Status:** resolved

## Options

- **Define "host" in the glossary** as the runtime a subscription **Provider** drives (Claude Code, the Copilot runtime), distinct from the **Provider**, which is what a **Step** names. The code then stays as it is, and the glossary's "Avoid: Host" is narrowed to "a **Provider** is not a host". The cost is two words that are easy to mix up, and a third meaning next to `McpHost`.
- **Rename in the code**: `HostAdapter` becomes `ProviderAdapter`, and so on. One word everywhere, at the cost of a wide, mechanical rename, and ADR 0006's wording needs the same change.
- **Rename only what is shared with `McpHost`**, so `host` means one thing per file.

Whichever is chosen:

- [x] GLOSSARY.md and ADR 0006 agree with the code.
- [ ] No identifier or comment means two things by "host". (`runs.ts` still calls an `McpHost` `host`; rename that one when next touched.)

**Decision:** the first option. GLOSSARY.md defines **Host** as the runtime a **Subscription Provider** drives, internal vocabulary only; a **Step** names a **Provider**. The code keeps `host`.

## Comments

The code review flagged this as a judgement call, not a defect. Prefer the first option unless the rename is cheap: "host" is the accurate word for the runtime, and **Provider** is deliberately the user's word.
