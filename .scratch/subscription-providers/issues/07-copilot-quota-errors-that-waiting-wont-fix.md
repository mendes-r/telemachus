# 07: Copilot quota errors that waiting won't fix

**What to build:** Ticket 04 maps a Copilot `session.error` of `rate_limit` or `quota` to "limit reached", and the engine pauses the **Run** for the **Operator**, who can **Resume** it after the limit resets. The adapter treats every `quota` error that way, including ones that no wait would fix, such as `billing_not_configured`. A pause that can never be resumed successfully is worse than a failure, because it looks recoverable.

Also, Copilot reports no reset time, so a limit pause on Copilot never says when to come back.

- `rate_limit`, and the `quota` errors that are about running out for now: still pause.
- `quota` errors about the account (no billing, no seat, not entitled to the model): fail the **Step** with Copilot's own message, so the **Operator** sees the real cause.
- A pause without a reset time says so plainly, instead of showing nothing.

**Blocked by:** a real Copilot smoke run (see [docs/subscription-providers.md](../../../docs/subscription-providers.md)). The error shapes were read from the SDK's types and not seen from the real service, so the split between the two kinds needs the real messages.

**Status:** open

- [ ] The kinds of `quota` error the real service reports are listed in the ticket, with the text Copilot gives for each.
- [ ] Only the ones that clear with time pause the **Run**. The others fail the **Step** with Copilot's message.
- [ ] A test through the fake client covers both kinds.
- [ ] The Run view's pause message works with no reset time.

## Comments

Claude Code has the same question for `billing_error`: ticket 03 maps it to "limit reached" too. It may be an account problem rather than a quota one. Check it in the same smoke run.
