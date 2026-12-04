# Telemachus

Telemachus extends an existing AI workspace with workflows whose order is enforced, not merely described. It reads the workspace's own resources where they already live and adds only what it needs to define, run and measure workflows.

## Language

### The workspace

**Workspace**:
A git repository that holds AI resources (AGENTS.md, skills, MCP servers) in their usual places. Telemachus adds to it and never takes ownership of it.
_Avoid_: AI workspace, project, repo (when meaning the resources)

**Resource**:
One AI building block found in the **Workspace**: an AGENTS.md file, a skill, or an MCP server configuration. It stays in its original location and format.
_Avoid_: Asset, artifact, component

### Workflows

**Workflow**:
A directed graph of **Steps** joined by **Transitions**. It is owned by Telemachus and stored in the **Workspace** under `.telemachus`.
_Avoid_: Toolchain, pipeline, chain

**Workspace Context**:
The AGENTS.md content given to every **Step** of every **Run**. It is never a **Step** itself.
_Avoid_: System prompt, global instructions

**Workflow Version**:
The committed state of a **Workflow** that a **Run** used. Performance is compared between **Workflow Versions**.
_Avoid_: Revision, release

**Step**:
One node of a **Workflow**: an instruction, a model, and the skills and **Tools** that are the only ones available while it is active. A skill brings its **Skill Scripts** with it.
_Avoid_: Node, stage, task, agent

**Visit**:
One arrival of a **Run** at a **Step** along a **Transition**, or at its start. A loop back to a **Step** is a new Visit.
_Avoid_: Pass, iteration

**Attempt**:
One try at a **Step**'s **Output** within a **Visit**. A failed **Guard**, including an **Operator**'s rejection, starts another Attempt, up to the limit the **Designer** sets.
_Avoid_: Retry, try

**Turn**:
One model call within an **Attempt**, plus the tool calls it requested. An Attempt repeats Turns until it produces an **Output** or reaches the Turn limit, which the **Designer** sets for each **Step**. An Attempt that reaches the limit without an **Output** fails the **Run**.
_Avoid_: Iteration, cycle, loop

**Required Skill**:
A skill a **Step** loads into context before it begins.

**Available Skill**:
A skill a **Step** may load on demand. Skills the **Step** doesn't declare can't be loaded at all.

**Tool**:
Anything the model can call during a **Step**: a built-in file or shell Tool, or an MCP tool. A **Step** is offered only the Tools it declares. A **Skill Script** is not a Tool: it is part of its skill.
_Avoid_: Function, capability, action

**Skill Script**:
An executable file in a skill's own `scripts` folder, which the model may run. It is part of the skill and is never declared or listed on its own: a **Step** that declares the skill may call its Skill Scripts once that skill is in context, and no other **Step** can. It runs as trusted code, with the same reach as the user's own scripts.
_Avoid_: Script tool, custom tool, helper, command

**Transition**:
A directed edge between two **Steps**, and the only way a **Run** can move from one to the other. It may carry a **Guard**.
_Avoid_: Edge, link, connection

**Output**:
What a **Step** declares it hands on when it finishes. Only the **Steps** that a **Transition** leads to can read it.
_Avoid_: Result, answer, artifact

**Guard**:
An optional, checkable fact that must be true before a **Transition** can be taken, such as an **Output** matching its schema or an **Operator** approving it. A model claiming that it is done is never a **Guard**.
_Avoid_: Condition, rule, check

**Eval**:
A score given to a **Step** for measuring quality, possibly by a model acting as judge. An **Eval** never decides which **Transition** a **Run** takes.
_Avoid_: Guard, test, check

**Run**:
One execution of a **Workflow**, from its first **Step** to completion or failure, isolated from other **Runs** and from the user's working copy.
_Avoid_: Execution, session, instance

**Run Input**:
A value a **Workflow** declares it needs before a **Run** can start. Only the first **Step** receives it.
_Avoid_: Prompt, parameters, arguments

**Draft Run**:
A **Run** of a **Workflow** with uncommitted changes. It has no **Workflow Version** and is left out of performance comparisons.
_Avoid_: Test run, dry run

### People

**Designer**:
The person who creates and edits **Workflows**, typically a team lead or platform owner.
_Avoid_: Author, admin

**Operator**:
The person who starts **Runs** of a **Workflow** someone else designed, and reviews their results.
_Avoid_: User, runner

### Modes

**Builder mode**:
The view for designing **Workflows**. It is a view, not a role: switching modes never changes what anyone may do.
_Avoid_: Editor mode, design mode

**Run mode**:
The view for starting, watching and reviewing **Runs**. A **Designer** may use it as freely as an **Operator**.
_Avoid_: Runner, runner mode, operator mode
