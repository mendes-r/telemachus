# 04: Operator Questions in one module

**What to build:** Understanding one **Operator Question** today means reading about six places:
- `interpreter.ts:276-311` (`askTool`, which counts questions and merges overlapping waits);
- `interpreter.ts:527-563` (the `told` flag and answers kept per visit);
- `runs.ts:397-442` (the `askOperator` closure and the `PendingQuestion` queue);
- `runs.ts:564-600, 641` (`answer`, `setAnswering`, `cancel`);
- `workflow-schema.ts:120` (`ANSWERING_BY_DEFAULT`);
- `ui/run-model.ts:78-80`, which pairs questions with their **Answers** by position.

Time waited is computed in two places with two clocks.

Create `src/engine/operator-questions.ts`, named after the glossary term (no new term):

- **Per Run:** it owns the pending queue, the answering switch, the `question-asked` and `question-answered` events, the instant `no-operator` and `refused` replies, and closing every open question on any abort. `Runs.answer`, `setAnswering` and `cancel` delegate to it. Saving the record stays in Runs.
- **Per attempt:** `questions.forAttempt({ step, attempt, earlier })` returns:
  - the finished `ask_operator` tool (name, description, schema, the refusal of an empty question, span attributes);
  - the `told` flag;
  - when the attempt ends, the answers to keep, the question count and the time waited.

  The module also exports the "Asking the Operator" prompt paragraph and `NO_OPERATOR_LINE`. `runStep` just adds them.
- **Kept answers stay in LangGraph state.** The module receives them (`earlier`) and returns them. The interpreter's reducers still decide when a visit ends and the answers are cleared. Moving them would break resume after a limit pause.
- **One injected clock** computes both measures [ADR 0007](../../../docs/adr/0007-operator-questions-are-a-blocking-tool-with-no-authority.md) records: the wait for each question, and the **Step**'s time waited as the union of overlapping waits.
- **Question ids.** `question-asked` and `question-answered` gain a `questionId`. The UI finds the waiting question by id, and pairs by order only for Run records saved before the change.
- **Unchanged:** `POST …/answer` still answers the oldest waiting question. Accepting a question id would be a separate ticket.

**Blocked by:** 02 (it replaces `askTool` in the smaller `runStep`)

**Status:** resolved

- [x] Logic for **Operator Questions** lives in `operator-questions.ts`. `runs.ts` and `interpreter.ts` only call it, apart from the reducers that clear kept answers.
- [x] Events carry `questionId`. `ui/run-model.ts` finds the waiting question by id, and a saved Run record without ids still shows its questions correctly.
- [x] Both wait measures come from the module's clock. Tests use a fake clock.
- [x] Most cases in `operator-questions.test.ts` and `not-answering.test.ts` hit the module directly, with no graph or host. About four end-to-end **Run** cases stay: ask → answer, cancel while waiting, answers kept across a rejected approval, and answers kept across a limit pause and resume.
- [x] `npm run check` and `npm run test:e2e` pass.
