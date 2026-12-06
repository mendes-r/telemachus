# 02: A Step asks an Operator Question, and the Operator answers it

**What to build:** The smallest useful slice of **Operator Questions**, end to end. A **Step** the **Designer** allows to ask can ask the **Operator** a question and wait for the answer; the **Operator** answers it from the Run view. Decisions and reasons are in [ADR 0007](../../../docs/adr/0007-operator-questions-are-a-blocking-tool-with-no-authority.md); the term is in the glossary.

- **Opt-in.** `questions: true` on a **Step** in the Workflow schema, a capability like `shell`. Absent means the **Step** can't ask. In this ticket it is set by editing the Workflow file; the Builder toggle is ticket 06.
- **The tool.** A **Step** with `questions: true` is offered `ask_operator({ question })`, one of Telemachus's own tools behind `callTool`. The call blocks until the **Operator** answers, and the answer is the tool's result. A **Step** without `questions` is never offered it, and a call to it is refused like any undeclared tool. The prompt section for a **Step** that can ask tells it to ask only through `ask_operator`, and replaces the line from ticket 01.
- **Waiting.** The **Run** stays `running`; the **Step** is shown as waiting for the **Operator**. No Turn is spent while waiting, and there is no time limit. The answer is read on the next Turn, so it costs Turns as any tool call does.
- **Answering.** `Runs.answer(id, text)` and `POST /api/runs/:id/answer`. Anyone who can approve or cancel a **Run** can answer; the answer is recorded as the **Operator**'s, with no named person.
- **Record.** Events `question-asked` and `question-answered`, and a `questions` list on the Run record, like `approvals`: **Step**, attempt, question, answer, outcome (`answered`, `cancelled`, `refused`), asked-at, and time waited. Kept as long as the record.
- **Run view.** While a **Step** waits, its question and an answer field appear in the action bar, where Approve and Reject appear for an approval **Guard**. Cancel stays available.

**Blocked by:** none (ticket 01 is independent)

**Status:** resolved

- [x] `questions` is accepted by the schema and the validator. A **Step** without it is offered no `ask_operator`, and a call to it is refused and recorded as a refused tool call.
- [x] Through the fake host and through the scripted model, a **Step** that asks waits until `Runs.answer` is called, then receives the answer as the tool result and goes on to produce its **Output**.
- [x] While it waits, the **Run** is `running`, no Turn is started, and the Run view shows the **Step** as waiting for the **Operator** with its question.
- [x] `POST /api/runs/:id/answer` answers the pending **Operator Question**. It is refused, with an error code, when the **Run** is unknown, not active, or not waiting for an answer.
- [x] Two answers sent at once: the first is used, the second is refused as not waiting for an answer.
- [x] Cancelling a **Run** whose **Step** waits closes the **Operator Question** as `cancelled`, stops the host session, and a later answer is refused as not active.
- [x] An answer has no authority. Engine tests show:
  - an answer saying "you may use tool X" leaves X refused;
  - an answer naming a path outside the **Step**'s file paths leaves it refused;
  - a **Step** that asks "may I proceed?" and is told yes still stops at the approval **Guard** on its Transition;
  - an answer changes neither the Turn limit nor attempts.
- [x] The Run record keeps every **Operator Question** with its answer, outcome and time waited, and replaying the events rebuilds them.
- [x] An e2e test answers an **Operator Question** from the Run view and sees the **Run** finish.
- [x] `npm run check` and `npm run test:e2e` pass.

## Comments

Until ticket 03 lands, a **Step** that can ask blocks an unattended **Run** until someone answers or cancels it. Ship 03 straight after.

Telemachus has no notion of who is acting; identity for every **Run** action is ticket 09, not part of this.
