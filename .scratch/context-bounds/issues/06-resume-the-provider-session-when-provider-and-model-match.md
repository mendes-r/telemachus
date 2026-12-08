# 06: Resume the Provider's session when Provider and model match

**What to build:** When the next Step in a **Context Bound** uses the same **Subscription Provider** and model as the previous one, the model doesn't re-read the context. Claude Code or Copilot resumes the session kept from the previous Step, and the next Step's start-of-Step message is sent into it. Otherwise, and whenever resuming fails, the Step replays the stored transcript, which stays the source of truth (ADR 0010). A host keeps a session past its Step only for Steps in a bound, and only until the bound's last Step closes or the Run ends. In every other case the "no persisted session" and delete-on-close lockdown of ADR 0006 holds. The engine decides when to resume; hosts only report a session handle (ADR 0008).

**Blocked by:** 05 (Subscription Providers and model rules)

**Status:** ready-for-agent

- [ ] Through the engine with the fake hosts: the same Provider and model resumes the previous session and sends no transcript again.
- [ ] A model change replays. A failed resume falls back to replay, and the Run continues.
- [ ] A kept session is closed or deleted when the bound's last Step ends, when the Run ends, fails or is cancelled, and when the Run is deleted.
- [ ] Steps outside any bound still use a session that isn't persisted and is deleted on close.
- [ ] The subscription-provider docs say what must be confirmed against the real services. The opt-in smoke tests are not run unless the user asks.
- [ ] `npm run check` passes.
