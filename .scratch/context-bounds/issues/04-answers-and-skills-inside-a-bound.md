# 04: Answers and skills inside a Context Bound

**What to build:** The Operator isn't asked again for what they already told a **Context Bound**, and skills aren't loaded twice:

- An **Answer** given to one Step reaches the later Steps of its bound through the shared context. It still reaches Steps outside the bound only through an **Output**, and never reaches an **Eval**.
- A Step in the bound that may not ask the Operator still can't ask, even though earlier Steps did.
- A **Required Skill** that an earlier Step in the bound already loaded isn't loaded again, unless it has changed since, which is possible in a **Draft Run**.
- A Step can load an earlier Step's **Available Skill** only if it declares it too.

See the spec (`../spec.md`), the glossary's **Operator Question**, and ADRs 0007 and 0010.

**Blocked by:** 01 (Tracer bullet)

**Status:** ready-for-agent

- [ ] Through the engine: an Answer given to A is in the context B receives, and absent from what a Step outside the bound receives.
- [ ] A Step without the asking capability is not offered the tool to ask, even inside a bound where earlier Steps asked.
- [ ] An unchanged Required Skill isn't loaded a second time. A skill changed between Steps is loaded again.
- [ ] An Available Skill declared only by an earlier Step can't be loaded by a later one.
- [ ] `npm run check` passes.
