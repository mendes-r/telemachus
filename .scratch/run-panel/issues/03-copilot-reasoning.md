# 03: Copilot Steps show their reasoning

**What to build:** A **Step** on a Copilot model shows a summary of its reasoning, as one on Claude Code does, without changing how much the model reasons.

**Blocked by:** None (can start immediately). Its result is easiest to see after 02.

**Status:** ready-for-agent

- [ ] Copilot sessions, new and resumed, ask for concise reasoning summaries; the reasoning effort is not set
- [ ] A model that can't summarise still runs as before
- [ ] What GitHub's documentation says about the credits summaries use is written in `docs/subscription-providers.md`, with anything not verified marked so. If they cost more, the option is left out and this ticket says why
- [ ] API Providers are asked for nothing new
- [ ] `npm run check` passes; the opt-in Copilot smoke test is run only if the user asks
