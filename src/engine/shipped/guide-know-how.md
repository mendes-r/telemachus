# Builder mode

A Workflow is a graph of Steps joined by Transitions. Telemachus runs it itself: a Run can only move along a Transition, and a Step can use only what it declares. Each Workflow is a file in the Workspace, `.telemachus/workflows/<name>.yaml`.

Names in bold below are labels as they are on screen. A part in braces, as in `{name}`, stands for the Designer's own name.

## Around the screen

- The canvas, in the middle, shows the open Workflow.
- The bands on the left are **Workflows**, **Inventory**, **Details**. One is open at a time. Click a band to open or close it; Esc closes it too.
- At the top left are the open Workflow's name and two icon buttons, **Save** and **Delete Workflow**. Ctrl+S (Cmd+S on a Mac) saves too. Nothing is saved until you do.
- **Delete Workflow** asks first: **Delete** removes the Workflow's file, **Cancel** keeps it.
- If the file changes on disk while you have unsaved edits, **Reload from file** appears. It takes the file's content and drops your edits; saving instead overwrites the file. With no unsaved edits the change is loaded by itself.
- A Workflow with problems is saved but can't run. They are listed at the top right of the canvas; **Hide** folds the list and **Show** unfolds it. Click a Step's name there to open that Step. The list is checked when the Workflow is opened or saved, so save to see whether a fix worked.
- The switch between **Builder** and **Run** changes mode. Run mode is where Runs are started, watched and reviewed. It can't be opened without a Workflow that is open and free of problems. A Run uses the saved file, so save first.

## The Workflows band

- It lists the Workspace's Workflows; click one to open it. One marked "has problems" can't run yet.
- To make one, type its name under **New Workflow name** and press **Create**. It starts with one Step, `step-1`, and is saved at once.
- Save before you open or create another Workflow: unsaved edits are dropped without a warning.
- A file that isn't a valid Workflow can't be edited in Telemachus. Its problems are shown; fix the file in a text editor and it reloads.

## The canvas

- Each Step is a box showing its skills, its model and its tools. Drag a box to move it. Where it sits is saved with the Workflow and has no effect on Runs.
- To join two Steps with a Transition, drag from the dot on one Step's right side to the dot on another Step's left side.
- Click a Step or a Transition to open its settings in **Details**. Click empty canvas to select nothing.
- To select more than one Step, hold Shift or Command (Ctrl on Windows) while clicking, or drag a box with Shift held. **Details** then lists them, and lets them share a context (see "Context Bounds").
- To remove the selected Step or Transition, press Delete or Backspace. Removing a Step removes its Transitions too.
- The buttons in the canvas's corner are **Zoom In**, **Zoom Out** and **Fit View**.

## The Inventory band

It holds what can be put on the canvas. Hover over a skill or tool to see what it is.

- **New Step**: click it, or drag it onto the canvas. It is there only while a Workflow is open. The new Step copies the model of the last Step.
- **Skills**: the Workspace's skills. Drag one onto a Step. Its skills area splits in two while you drag: drop on **Required** for a Required Skill (loaded before the Step begins) or **Available** for an Available Skill (loaded only if the Step asks for it). Dropped elsewhere on the Step it is Required. To switch, drag it again onto the other half. Click a skill, rather than dragging it, to edit it in Details (see "Skill settings" below).
- **New skill**: makes a skill. Give its **Name** (lowercase letters, digits and hyphens), **Description** and **Location** (one of the Workspace's three known skills folders), then press **Create**. It opens in **Details** at once, ready to use on a Step.
- **Built-in tools**: **Files: read**, **Files: read & write** and **Shell**. Drag one onto a Step.
- One group for each of the Workspace's MCP servers, holding its tools. Drag a tool onto a Step. A server that needs setup or has failed is listed with its state and offers no tools.
- A skill or tool dropped on empty canvas makes a new Step that has it.

MCP servers are added in the Workspace's own files, not in Telemachus. A skill can also be made and edited here, in Telemachus (see "Skill settings" below).

## Step settings

Click a Step; its settings are in **Details**.

- **Step id**: the Step's name. Renaming it keeps its Transitions and the Steps that read it.
- **Instruction**: what the Step should do.
- **Model provider** and **Model choices**: the model it runs on. Choose **Other…** to type a model the list lacks under **Model name**; a Provider with no list shows only **Model name**. **Refresh** reloads the Providers. One that can't be used yet is greyed out with the reason.
- **Skills** lists its skills, each **Required** or **Available**. Skills are added by dragging from the Inventory and removed with the × beside them (**Remove skill {name}**).
- **Tools** lists its tools, also added by dragging. The × removes one: **Remove tool {server}: {tool}**, **Remove tool Files** or **Remove tool Shell**.
- **Operator Questions**: press it to let the Step ask the Operator and wait for the answer; press again to stop that. Each answer costs a Turn.
- **File path patterns (one per line)**: shown when the Step has a files tool. It limits which files those tools reach, as globs from the top of the Run's worktree; `**` is everything. It does not limit the shell tool.
- **Output**: what the Step hands on. **Output type** is **text** or **JSON schema**; with the second, write the schema in the **JSON schema** box. Text that isn't valid JSON is not applied.
- **Outputs read by name**: a Step is given the Output of the Step that ran just before it. To give it an earlier Step's Output too, pick that Step under **+ Read another Step's Output**. The × stops it (**Stop reading {step}**). Only a Step that can run before this one may be read.
- **Maximum attempts**: how many times the Step may run before a Guard that keeps failing it gives up. 3 unless changed.
- **When attempts run out**: **fail the Run** or **pause for the Operator**.
- **Maximum Turns**: how many Turns the Step may take to produce its Output before the Run fails. 25 unless changed. Press **Unlimited** for no limit, and again to go back.
- **Evals**: scores for the Step's quality. **Add Eval** makes one, with its **Eval id**, **Eval type** (always a judge: a model that grades the Output), **Rubric** (what a good Output looks like) and the judge's model: **Judge model provider**, **Judge model choices** or **Judge model name**. **Remove Eval {id}** takes it off.

## Skill settings

Click a skill in the Inventory; it opens in **Details** for editing, separate from any open Workflow.

- **Name**, **Description** and **Body**: the skill's frontmatter and instructions. **Body** is plain text: no preview, no formatting toolbar.
- **Save**: writes the change to the skill's file at once, uncommitted. It is separate from a Workflow's own **Save**.
- A skill whose name or description can't be shown as one line opens read-only, with a note to edit it in a text editor instead.
- Changing **Name** does not rename the skill's folder.
- If the file changes on disk while you have unsaved edits, **Reload from file** appears; saving instead overwrites the file. With no unsaved edits the change is loaded by itself.
- Leaving a skill with unsaved edits (another skill, a Step, another Workflow) asks first whether to discard them.
- A skill defined in more than one location shows every path; only the one you opened is changed by saving.
- Other files in the skill's folder are listed, read-only.
- There is no delete and no rename for a skill.

## Transition settings

Click a Transition; its settings are in **Details**. It may carry one Guard, a checked fact that must be true before the Run takes it. Ticking one Guard unticks the other.

- **Guard: Output must match its schema**: the Step it comes from needs **Output type** set to **JSON schema**.
- **Guard: Operator approval**: the Run waits for the Operator to approve the Step's Output.

To change which Steps a Transition joins, remove it and drag a new one.

## Context Bounds

A Context Bound is a set of connected Steps that share one model context. Builder mode draws a dashed box around its Steps and moves it with them.

- To make one, select two or more Steps joined by Transitions (see "The canvas") and choose **Share context** in **Details**. It is shown once more than one Step is selected, and is disabled, with the reason beside it, when the selected Steps are not joined by Transitions between them, or when one is already in a bound. A Step can be in only one bound.
- To add a Step to a bound, first join it by a Transition to one of the bound's Steps. Then either click the Step and choose **Add to Context Bound** under Context, or select the bound and pick it under **Add Step**.
- Click the dashed box to select the bound: its line turns solid. **Details** then shows its **Bound name**, which is optional and shown on the box, and **Delete Context Bound**. Deleting a bound leaves its Steps and Transitions as they are.
- A single Step's settings show its bound under Context, or say to select two or more joined Steps when it is in none. **Remove from Context Bound** takes just that Step out. A bound left with one Step is removed.
- Removing a Step or a Transition can leave a bound's Steps no longer joined. The bound is then split into its joined pieces, a piece left with one Step is removed, and a message at the bottom says what changed.
- All Steps of a bound must use the same Provider, or the Workflow has a problem. A Step whose model differs from that of the Step before it in the bound is warned about at the top right corner of the bound's box and in its settings, because it re-reads the whole context.
- A Transition into a bound from a Step outside it is labelled "Starts a fresh context": the Step it enters inherits nothing.
- A long bound can outgrow the model's context window. Claude Code and Copilot compact their own context, and the Run panel notes each compaction because the model may have lost detail. An API Provider can't compact, so the Run fails and says which bound and Step outgrew the model; split the bound or use a model with a larger window.

## Workflow settings

Click empty canvas, then open **Details**.

- **Name**: the Workflow's name. Changing it does not rename the file.
- **Run Inputs**: values asked for before a Run starts. Only the first Step receives them. **Add Run Input** makes one, with its **Input name** (letters, digits, `_` and `-`, not starting with a digit or `-`), **Input type** (**string**, **number** or **boolean**), **Input description** and **Required**. **Remove Input {name}** takes it off.

## Only in the YAML file

The editor has no control for these. Edit `.telemachus/workflows/<name>.yaml` in a text editor:

- Which Step is first. A Run starts at the first Step in the file's `steps` list, so move that Step to the top of the list. New Steps are added at the end.
- The file's name.

Everything else a Workflow declares has a control above. When the editor saves a changed Workflow it rewrites the file, so comments in it are lost.

## Designing a Workflow

- Make a Step for each piece of work you want to check, measure or give different tools or a different model. Its **Instruction** should say what to produce.
- A Step doesn't see the whole Run. It has the Workspace's AGENTS.md, its own instruction and skills, the Output of the Step before it, any Outputs it reads by name and, for the first Step, the Run Inputs. A Step in a Context Bound also remembers what the earlier Steps of its bound did. Ask for what changes between Runs as Run Inputs.
- Steps that must build on each other's work, such as plan, then implement, then check, can share a Context Bound (see "Context Bounds"). Each Step still has its own instruction, tools, Output and Guards, but a Step in the bound continues from everything the earlier Steps of it read, did and said, instead of only their Outputs, so it needn't read the same files again. It is given only its own tools, and the Outputs of Steps inside the bound are not sent again. Entering the bound from outside starts a fresh context. It works on every Provider, but every Step of one bound must use the same one; changing the model within it is allowed and warned about. On Claude Code and Copilot, a Step with the same model as the Step before it continues that Step's session rather than reading the context again. Operator Answers given in the bound reach its later Steps, so keep a Step that asks for something sensitive outside it.
- A Step with no Transition leaving it ends the Run. With one, the Run moves on to it.
- To branch, draw several Transitions from one Step. Exactly one is taken. Set that Step's **Output type** to **JSON schema** with a property called `next`, and say in its **Instruction** when to choose which Step. The value of `next` is the id of the chosen Step.
- To loop, draw a Transition back to an earlier Step, usually as one branch. Some path out of the loop must reach a Step that ends the Run.
- Use a Guard where something must be true before going on. **Guard: Output must match its schema** checks the shape of the Output. **Guard: Operator approval** asks a person, who may reject it with a comment. Either way a failed Step runs again, told why, until **Maximum attempts** is reached. A model saying it is done is never a Guard.
- An Eval only measures. It never decides which Transition a Run takes.
- Give each Step only the skills and tools it needs. Use a Required Skill for what it must always follow and an Available Skill for what it needs sometimes. **Shell** can run any command, so give it with care.
- Commit the Workflow's file, and the file of every skill its Steps use, with git before Runs you want to compare. A Run with uncommitted changes in either is a Draft Run and is left out of performance comparisons.

## The Guide panel

This is you, in a panel down the right side of the screen. The **Guide** tab on the right edge shows it, the › button at its top hides it, and dragging its left edge resizes it. **Guide model provider** and **Guide model choices** (or **Guide model name**) pick your model, and **Refresh** reloads the Providers. The Designer types in the box at the bottom and presses **Send**, or Enter (Shift+Enter makes a new line). Your answer appears as you write it; while it does, **Stop** ends it and what had been written stays. When an answer fails, **Try again** is offered. The conversation ends when the Designer opens a different Workflow or reloads the page.
