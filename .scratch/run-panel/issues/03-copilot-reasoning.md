# 03: Copilot Steps show their reasoning

**What to build:** A **Step** on a Copilot model shows a summary of its reasoning, as one on Claude Code does, without changing how much the model reasons.

**Blocked by:** None (can start immediately). Its result is easiest to see after 02.

**Status:** resolved

- [x] Copilot sessions, new and resumed, ask for concise reasoning summaries; the reasoning effort is not set
- [x] A model that can't summarise still runs as before
- [x] What GitHub's documentation says about the credits summaries use is written in `docs/subscription-providers.md`, with anything not verified marked so. If they cost more, the option is left out and this ticket says why
- [x] API Providers are asked for nothing new
- [x] `npm run check` passes; the opt-in Copilot smoke test is run only if the user asks

## Outcome

- Only a model Copilot lists as having configurable reasoning is asked, because the SDK doesn't say which can summarise. One that refuses is run again without, in the same Turn.
- GitHub's documentation doesn't say whether summaries use more credits, so the option is kept and the question is marked as not verified in `docs/subscription-providers.md`.
- Tested against fakes only. The opt-in Copilot smoke test was not run.
