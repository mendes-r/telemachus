# A Retrospective is outside the Run it examines, and changes nothing

A **Designer** can see that a **Step** took 17 minutes, but not why, nor what to change. A **Retrospective** answers that for one finished **Run**. It is made by Telemachus on request, after the **Run** has ended, from the **Run**'s record; it is never a **Step** of the **Workflow**. It only proposes: a **Workflow** is still changed, and a skill still written ([ADR 0009](0009-skills-written-in-place.md)), only by the **Designer**.

What a **Run** spent is worked out by Telemachus from the record's events, and the model explains it. Every finding names the events it rests on, and a finding that names none, or one that doesn't exist, is dropped.

## Considered Options

- **A last Step in the Workflow** (Matt's Flow once had a `Retro` **Step**): needs nothing new, but a **Step** reads only the **Outputs** handed to it, not what other **Steps** did; a **Run** that fails never reaches it; and what it spends counts as the **Workflow**'s own in Performance and **Measurements**.
- **Running the Workspace's own `retro` skill**: it examines one coding session and the repository around it. A **Run** has a session per **Step** or **Context Bound**, and its causes are often in the **Workflow**: what a **Transition** hands on, an instruction, a model.
- **Giving the model the whole record**: one real record was 1.1 MB, 779 KB of it a single tool result. It is given a summary, and read-only tools to look up the rest.
- **Applying the changes it proposes**: quicker, but one **Run** is one sample, and a wrong cause would be written into the **Workflow** that every later **Run** uses.

## Consequences

- The model has no shell, so it can't test a cause. A finding says whether its cause is shown by the **Run** or only likely.
- It never says what a change would save. A **Measurement** of the changed **Setup** does.
- A **Run**'s record is not changed by a **Retrospective**, and what a **Retrospective** spends is no part of the **Run**'s figures or Performance.
- What the **Run** read and wrote goes to the **Provider** of the **Model Profile** picked for the **Retrospective**, which may be one the **Run** never used. The one who starts it is told so.
