# Telemachus

Telemachus extends an existing AI workspace with workflows whose order is enforced, not merely described: the graph decides, the model works. It reads the workspace's own resources where they already live and adds only what it needs to define, run and measure workflows.

## Language

### The workspace

**Workspace**:
A git repository that holds AI resources (AGENTS.md, skills, MCP servers) in their usual places. Telemachus adds to it and never takes ownership of it. A skill may be created or edited from Telemachus itself, in place, but only when the **Designer** saves it; every other **Resource** stays read-only.
_Avoid_: AI workspace, project, repo (when meaning the resources)

**Resource**:
One AI building block found in the **Workspace**: an AGENTS.md file, a skill, or an MCP server configuration. It stays in its original location and format. A skill is the one kind of **Resource** Telemachus may write, in place, and only when the **Designer** saves it.
_Avoid_: Asset, artifact, component

### Workflows

**Workflow**:
A directed graph of **Steps** joined by **Transitions**. It is owned by Telemachus and stored in the **Workspace** under `.telemachus`.
_Avoid_: Toolchain, pipeline, chain

**Workflow Template**:
A ready-made **Workflow** shipped with Telemachus that a **Designer** can start a new **Workflow** from. The new **Workflow** is a copy and keeps no tie to its **Workflow Template**: a later change to the **Workflow Template** never reaches it. Each **Workflow Template** follows one known pattern, such as a review loop, and says when to use it.
_Avoid_: Pattern (for the thing itself), blueprint, preset, recipe, starter

**Workspace Context**:
The AGENTS.md content given to every **Step** of every **Run**. It is never a **Step** itself.
_Avoid_: System prompt, global instructions

**Workflow Version**:
The committed state of a **Workflow** that a **Run** used, together with the skills its **Steps** declare and the **Model Profiles** they name: a change committed to any of them makes a new **Workflow Version**. Performance is compared between **Workflow Versions**. A **Setup** that was committed is a **Workflow Version**.
_Avoid_: Revision, release, variant

**Step**:
One node of a **Workflow**: an instruction, a **Model Profile**, and the skills and MCP tools that are the only **Resources** available while it is active. Telemachus starts it when a **Transition** leads to it: no model starts, briefs or judges a **Step**, and none chooses the next one. So a **Step** is not a sub-agent.
_Avoid_: Node, stage, task, agent, sub-agent

**Turn**:
One model call within a **Step**, plus the tool calls it requested. Not a chat exchange: one reply can take several Turns. A **Step** repeats Turns until it produces its **Output** or reaches its Turn limit, which the **Designer** sets once for the whole **Workflow** or leaves unlimited. A **Step** that reaches the limit without an **Output** fails the **Run**. The Turns each **Step** took are measured.
_Avoid_: Iteration, cycle, loop

**Visit**:
One time a **Run** enters a **Step** through a **Transition**, or as its first **Step**. A **Step** in a loop has several. Within a visit the **Step** may take several attempts: a retry after a rejected approval, or after a resume, is the same visit. A **Step**'s measurements are the sum of its visits, and the number of visits is measured. A **Step** that fails the **Run** is still measured for the time and attempts of its visit, though what its last attempt spent is lost.
_Avoid_: Iteration, pass, execution

**Provider**:
The service a **Step** reaches its model through and is billed by. It is one of two kinds: an **API Provider**, reached with its own key (or locally, for Ollama), or a **Subscription Provider**, reached through a subscription the user already has in Claude Code or Copilot. A **Provider** only runs the model; the **Step** still decides which tools, skills and files it can reach. The editor lists only what Telemachus supports, says which kind each is, and shows why one can't be used yet (no key, not signed in).
_Avoid_: Backend. A **Provider** is not a host.

**Model Profile**:
A name the **Workspace** gives to one model of one **Provider**, such as "fast" for a small model reached through Copilot. A **Step** and the **Guide** name a **Model Profile**, never a **Provider** or a model directly. A **Run** records both the name and the **Provider** and model it stood for when the **Run** started.
_Avoid_: Model alias, preset, model config

**Connection**:
How one machine reaches a **Provider**: where it signs in and which address it calls. It is kept on that machine, not in the **Workspace**, so the same **Model Profile** can be reached through a different **Connection** on a teammate's machine. It holds no keys or tokens: those come from the shell or the **Workspace**'s `.env`.
_Avoid_: Provider settings, credentials, account

**API Provider**:
A **Provider** reached through its own API with a key from the **Workspace**, or locally. Its models are listed from its own model list when it has one.

**Subscription Provider**:
A **Provider** reached through the user's own login to a tool they already pay for, driven through that tool's SDK. It reports its own models and whether the user is signed in.

**Host**:
The runtime a **Subscription Provider** drives (Claude Code, the Copilot runtime). Internal vocabulary: a **Step** names a **Provider**, never a host.

**Required Skill**:
A skill a **Step** loads into context before it begins.

**Available Skill**:
A skill a **Step** may load on demand. Skills the **Step** doesn't declare can't be loaded at all.

**Transition**:
A directed edge between two **Steps**, and the only way a **Run** can move from one to the other. Of several out of one **Step**, a **Run** takes all, or those that name a deciding value the **Output** holds; two or more taken together each start a **Parallel Path**. Each of several may name the **Output Fields** it hands on. It may carry a **Guard**.
_Avoid_: Edge, link, connection

**Parallel Path**:
One of several lines of **Steps** that a **Run** works through at the same time, from a **Transition** out of the **Step** that started them all to the **Joining Step**. It may hold choices and loops, but the only way out of it is into the **Joining Step**.
_Avoid_: Branch, fork, thread, lane

**Joining Step**:
The one **Step** where **Parallel Paths** meet. It starts once every **Parallel Path** that was started has reached it, receives their **Outputs**, and works on their file changes brought together.
_Avoid_: Merge step, join node, barrier

**Output**:
What a **Step** hands on when it finishes: free text, or the **Output Fields** it declares. Only the **Steps** that a **Transition** leads to can read it, and only the **Output Fields** that **Transition** hands on: all of them, unless it names some.
_Avoid_: Result, answer, artifact

**Output Field**:
One named value a **Step** declares its **Output** holds: a text, a number, a yes/no, a choice of one or of several among options, or a list. A declared field is always checked. When several **Transitions** leave a **Step**, one required choice, choices or yes/no field may decide which are taken: the **Designer** says which values take which **Transition**. Without one, all are.
_Avoid_: Schema, property, parameter, variable

**Context Bound**:
A connected set of two or more **Steps** of a **Workflow** that share one model context: each **Step** in it continues from everything the earlier **Steps** in it read, did and were told. A **Step** belongs to at most one, and what it may do is still set by its own declaration: the bound decides only what it remembers. Entering it from a **Step** outside it starts a fresh context, unless it has a **Kept Context**.
_Avoid_: Session, thread, conversation, memory, group

**Kept Context**:
The context of a **Step** or a **Context Bound** that the **Designer** lets last for the whole **Run**: each new **Visit** continues from the earlier ones instead of starting fresh, and no **Step** outside it sees it. A **Step** in a **Context Bound** has none of its own: only the bound can have one.
_Avoid_: Session, memory, history, persistent context

**Guard**:
An optional fact that must be true before a **Transition** can be taken: an **Operator** approving the **Output**. One approval covers every **Transition** the **Output** takes. It does not decide which **Transition** is taken. A model claiming that it is done is never a **Guard**.
_Avoid_: Condition, rule, check

**Operator Question**:
What an active **Step** asks the **Operator**, waiting until the Operator answers. Only a **Step** its **Designer** allows to ask can ask one. The answers are read only by the **Step** that asked, during that **Visit** to it (a later attempt of the same **Visit** is given them too), and during its later **Visits** when it has a **Kept Context**: they never reach later **Steps**, except through the **Step**'s **Output** or, for the later **Steps** of its **Context Bound**, through the context they share. An **Operator Question** takes no **Turn** of its own; the **Operator Questions** a **Step** asked and the time it waited for answers are measured.
_Avoid_: Chat, conversation, message, prompt, interjection

**Answer**:
What the **Operator** replies to an **Operator Question**, given back to the **Step** as the result of its question: text, images or both. An **Answer** has no authority: it grants no tool, path or approval, and neither does an image in it. Its images are never saved: they are held in memory until the **Run** finishes. Not an **Output**.
_Avoid_: Response, reply, Output

**Run**:
One execution of a **Workflow**, from its first **Step** to completion or failure, isolated from other **Runs** and from the user's working copy.
_Avoid_: Execution, session, instance

**Run Input**:
A value a **Workflow** declares it needs before a **Run** can start. Only the first **Step** receives it.
_Avoid_: Prompt, parameters, arguments

**Draft Run**:
A **Run** of a **Workflow** with uncommitted changes, with an uncommitted or never-committed skill that one of its **Steps** declares as a **Required Skill** or **Available Skill**, or with an uncommitted change to a **Model Profile** one of its **Steps** names. It has no **Workflow Version** and is left out of performance comparisons.
_Avoid_: Test run, dry run

**Retrospective**:
An examination of one finished **Run**, whether it succeeded, failed or was cancelled, that explains what its **Steps** spent and why, and proposes changes. It is made only when someone asks for it. Each finding says where its change belongs: the **Workflow**, a skill, the AGENTS.md, the repository's environment, or Telemachus itself. It is not a **Step** and not part of the **Run** it examines: it changes nothing and gives no grade.
_Avoid_: Feedback, retro, review, analysis, post-mortem

### Benchmarks

**Benchmark**:
The **Benchmark Cases** of one **Workflow**, on which its **Setups** are measured and compared. Each **Workflow** has at most one, kept in the **Workspace**, and it grows by one **Benchmark Case** each time a **Run** of that **Workflow** is frozen.
_Avoid_: Eval, test suite, dataset

**Benchmark Case**:
One fixed problem in a **Benchmark**, made by freezing a finished **Reference Run** of its **Workflow**: the commit of the **Workspace** that **Run** started from, the **Run Inputs** it was given, and the **Grader** that judges a result. What the **Reference Run** did, measured and was graded is kept beside it as a reference, never as the baseline of a **Comparison**. It belongs to the **Workspace** it was frozen in.
_Avoid_: Task, test case, sample, example, snapshot

**Reference Run**:
A **Run** flagged before it starts to become a **Benchmark Case**, with the criteria its **Grader** will apply. When it finishes it is graded, the **Designer** gives a **Calibration Label**, and then freezes it as a **Benchmark Case** or discards it. A **Run** not flagged before it starts is never frozen and never graded. Seen from inside a **Step**, it is an ordinary **Run**.
_Avoid_: Frozen run, golden run, baseline run

**Grader**:
What turns one finished **Trial** into a pass, a fail or a score, from what the **Trial** left behind and never from what its model claims. It never affects which **Transition** a **Run** takes.
_Avoid_: Eval, judge (for graders in general), check, scorer

**Judge Grader**:
A **Grader** that has a model, through a **Model Profile** named in its **Benchmark**, grade what one **Trial** left behind against what the **Designer** wrote a good result is, on its own and never beside another **Trial**. Its reasoning is kept with the grade.
_Avoid_: LLM-as-a-judge, evaluator, critic; rubric and judge instruction (for what a good result is)

**Judge Panel**:
Three to five judges, each a **Model Profile**, from at least three different **Providers**, that a **Judge Grader** asks instead of one: their grades are combined by vote into one grade for a **Trial**.
_Avoid_: Jury, ensemble, committee

**Calibration Label**:
The **Designer**'s own grade of one **Trial**'s result, kept in the **Benchmark** with a copy of that result, against which a **Judge Grader**'s or **Judge Panel**'s grades are measured.
_Avoid_: Ground truth, gold label, annotation

**Unverified Judge**:
A **Judge Grader**'s judge or **Judge Panel** that had not met its **Benchmark**'s calibration thresholds when a **Measurement** was made with it, as the **Designer** asked. Nothing shows that the **Measurement**'s grades agree with the **Designer**'s, and it and every **Comparison** with it say so.
_Avoid_: Uncalibrated run, untrusted judge

**Measurement**:
One **Setup** measured over every **Benchmark Case** of a **Benchmark**, several times each, kept with its **Setup**, its **Trials** and their grades. It compares nothing: a **Comparison** does, whenever the **Designer** chooses, so a **Setup** is measured once and set against any other later.
_Avoid_: Benchmark Run, eval run, experiment, test run (it is not a **Run**: its **Trials** are)

**Trial**:
One **Run** of one **Setup** on one **Benchmark Case**, started by a **Measurement**: a **Simulated Operator** answers its **Operator Questions** and its **Guards** are approved automatically. Seen from inside a **Step**, nothing tells it apart from an ordinary **Run**. It is a **Run** in every other respect.
_Avoid_: Sample, attempt, epoch, iteration

**Simulated Operator**:
A **Model Profile**, named in a **Benchmark**, that answers a **Trial**'s **Operator Questions** in the **Operator**'s place, briefed with the questions and **Answers** of the **Reference Run** its **Benchmark Case** was frozen from. What it gives is an ordinary **Answer**, with no more authority. It never approves a **Guard**.
_Avoid_: User simulator, fake operator, stand-in operator

**Setup**:
The Workflow file, the skills its **Steps** declare and the **Model Profiles** they name, as the working copy had them when a **Measurement** started, committed or not, or as a chosen commit holds them, and identified by a hash of their content. Two **Measurements** of the same hash measured the same thing. It is kept whole with the **Measurement**, so what was measured can be opened later.
_Avoid_: Snapshot, configuration, build

**Comparison**:
Two **Measurements** of the same **Benchmark** set side by side, the baseline and the candidate, ending in a **Verdict**. Only **Benchmark Cases** and **Graders** unchanged since both were measured are paired; the others are listed as excluded. It is kept with the **Margin** and **Guardrails** it used, and one made again with other values leaves the earlier one in view.
_Avoid_: Diff, A/B test

**Verdict**:
What a **Comparison** concludes about the candidate against the baseline, from how often the candidate's **Trials** beat the baseline's on the same **Benchmark Case**: better, better but not by the margin, worse, no meaningful difference, or can't tell.
_Avoid_: Winner, result

**Margin**:
The smallest gain worth having, as how many more pairs of **Trials** out of 100 the candidate must win than lose, chosen when a **Comparison** is made, with a default.
_Avoid_: Threshold, minimum effect

**Guardrail**:
A limit the Designer may set when a **Comparison** is made on how much more the candidate may cost or take than the baseline: cost, **Turns**, duration or **Visits**. It never changes the statistics of the **Verdict**, which says when a better candidate breaks one. It is not a **Guard**.
_Avoid_: Constraint, cap

**Trial repository**:
The repository made for one **Trial**: the history of the **Workspace** up to the **Benchmark Case**'s commit and nothing after it, with the **Setup** laid over it as uncommitted changes. A **Trial** works in it instead of a worktree and branch of the **Workspace**.
_Avoid_: Sandbox, clone

**Trial Confinement**:
What the operating system holds a **Trial**'s tools and its **Grader** to: only its own **Trial repository** (a **Parallel Path** that could change files, only its own copy of it) and hidden files, only the network hosts and environment its **Benchmark** names, and a time limit. A **Measurement** without it is marked unconfined.
_Avoid_: Sandbox, container, jail

### Messages

**Notice**:
A message to the **Designer** or **Operator** about an error, a warning or something worth knowing. It has one level: info, warning or error. Every mode puts it in the same place, the messages sign at the top right of the window, with the open **Workflow**'s problems, so it never covers a control. What is wrong with one field is not a **Notice**: it is said beside that field.
_Avoid_: Alert, toast, banner, flash, message box

### People

**Designer**:
The person who creates and edits **Workflows**, typically a team lead or platform owner.
_Avoid_: Author, admin

**Operator**:
The person who starts **Runs** of a **Workflow** someone else designed, answers their **Operator Questions**, and reviews their results.
_Avoid_: User, runner

### Modes

**Builder mode**:
The view for designing **Workflows**. It is a view, not a role: switching modes never changes what anyone may do.
_Avoid_: Editor mode, design mode

**Outline**:
The band of **Builder mode** that lists everything in the open **Workflow** and opens what is selected in its place in the list, with its settings under its name.
_Avoid_: Details, inspector, properties

**Guide**:
The help in **Builder mode** that a **Designer** converses with to find their way around the editor and to design a **Workflow**. It only gives instructions for the **Designer** to carry out: it never changes a **Workflow** and has no tools. It answers through a **Model Profile** each **Designer** picks for themselves. It is not a **Step**, and a conversation with it is not a **Run**.
_Avoid_: Bot, assistant, agent, copilot

**Run mode**:
The view for starting, watching and reviewing **Runs**. A **Designer** may use it as freely as an **Operator**.
_Avoid_: Runner, runner mode, operator mode

**Benchmark mode**:
The view for keeping **Benchmarks**, measuring the open **Workflow** with **Measurements** and reading **Comparisons** of them. Like the other modes it is a view, not a role.
_Avoid_: Eval mode, test mode, lab

**Run panel**:
The part of **Run mode**, beside the timeline of the **Run**, that follows one **Run** **Step** by **Step** and holds what it waits on from the **Operator**. It is not a chat: the **Operator** cannot speak unasked.
_Avoid_: Chat, sidebar, console
