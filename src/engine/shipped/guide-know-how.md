# Builder mode

A Workflow is a graph of Steps joined by Transitions. Telemachus runs it itself: a Run can only move along a Transition, and a Step can use only what it declares. Each Workflow is a file in the Workspace, `.telemachus/workflows/<name>.yaml`.

Names in bold below are labels as they are on screen. A part in braces, as in `{name}`, stands for the Designer's own name.

## Around the screen

- The canvas, in the middle, shows the open Workflow.
- The bands on the left are **Inventory** and **Outline**. One is open at a time. Click a band to open or close it; Esc closes it too. The Inventory holds what can be added; the Outline holds the settings of what is in the Workflow (see "The Outline band").
- The gear at the left of the mode switch, **Settings**, opens the settings view: the Workspace's Model Profiles and this machine's Connections (see "Model Profiles and Connections"). It is there in Run mode too.
- At the top left are the open Workflow's name and two icon buttons, **Save** and **Delete Workflow**. Ctrl+S (Cmd+S on a Mac) saves too. Nothing is saved until you do.
- Once the Workflow has been measured, a note beside the buttons gives the newest Measurement: its mean grade and its date, and whether the Workflow has changed since (or has unsaved edits, which are never measured). Clicking it opens that report in Benchmark mode. To measure it, switch to Benchmark mode and press Measure there; measure again after a change, then compare the two.
- A Workflow file may still give a Step its own Provider and model, as older files did. Opening it makes a Model Profile for each, named after them, and a message in the messages sign lists the new ones. **Review Model Profiles** opens the settings view, where they can be renamed before you save; to merge two, pick one of them on every Step. Nothing is written until you save, renaming them included.
- **Delete Workflow** asks first: **Delete** removes the Workflow's file, **Cancel** keeps it. When the Workflow has a Benchmark (its Benchmark Cases, kept on the branch `telemachus/benchmarks`), it asks what becomes of that too: **Delete Workflow only** removes only the file, and a Workflow made later with the same file name takes the Benchmark up again; **Delete with Benchmark** removes both. A Benchmark follows its Workflow when the Workflow is renamed (its name changed in the Outline), because it is found by the Workflow's file name.
- If the file changes on disk while you have unsaved edits, **Reload from file** appears. It takes the file's content and drops your edits; saving instead overwrites the file. With no unsaved edits the change is loaded by itself.
- Every message, in every mode, goes to one place: the messages sign at the top right of the window. It shows only when there is something to say, takes the colour of the most serious new message (red for a problem or an error, amber for a warning, blue for news), counts the new ones, and pulses when one arrives. A new error, warning or info opens its list at once, so it isn't missed; a click anywhere else, Esc, or the sign again closes it, and it stays closed until something new arrives. The Workflow's problems open it only for a file that can't be shown at all; otherwise click the sign to list them. Each message has × to put it away, and some carry a button that deals with the cause. While the settings view is open the sign is inside it.
- A Workflow with problems is saved but can't run. Its problems are listed first in the messages sign, which stays red until they are fixed. Click a Step's name there to open that Step. The list is of the Workflow as it is on screen, unsaved edits included: it is checked again a moment after each edit, so a fix shows there before you save.
- The switch between **Builder**, **Benchmark** and **Run** changes mode, and the open Workflow stays open in all three.
- Benchmark mode measures the open Workflow and reads the results, in its own dark purple colours. The open Workflow is drawn faded and read-only behind its three bands, Measurements, Benchmark Cases and Settings. One is open at a time; click a band to open or close it. An open band is narrow beside the Workflow; the arrow at its top right, Use the full width, stretches it over the whole Workflow without changing the order of the bands, and Narrow the band puts it back. A report always opens at the full width. With no Workflow open it says to open one.
  - At the top left are the Workflow's name, Measure (the fluorescent green circle, as Start is in Run mode) and, once it has been measured, the newest Measurement's mean grade, which opens the Measurements band.
  - A Workflow has one Benchmark, found by the Workflow: it has no name or Run Inputs of its own, and its Benchmark Cases use the Workflow's Run Inputs.
  - Measurements says whether the Workflow has changed since it was last measured (or has unsaved edits, which are never measured), then lists its Measurements, newest first, each with its mean grade, its date and the commit it measured, or draft when what was measured matches no commit. Between two Measurements is the verdict of their Comparison when one was made, or Compare with to make one. Comparisons of two that are not next to each other are listed below, under Other Comparisons, and Compare… sets any two side by side. Click a Measurement or a verdict to read its report; All Measurements goes back to the list. Delete, beside each Measurement, removes it after asking: the confirmation names the Comparisons that use it, as baseline or candidate, and they are deleted with it. It is unavailable while the Measurement is measuring, so stop it first. The Benchmark Cases, their criteria and the Calibration Labels are kept, and so are the other Measurements; the mean grade at the top left falls back to the newest one left. The delete is a commit on the branch `telemachus/benchmarks` on this machine; it reaches teammates only when Share is clicked. Delete all Measurements, at the foot of the band, removes every Measurement of the open Workflow and the Comparisons that use them, after asking with the counts (Delete 5 Measurements and 3 Comparisons of the Workflow? Its Benchmark Cases are kept.); it is unavailable while any of them is measuring, keeps the Benchmark Cases, their criteria and the Calibration Labels, leaves other Workflows alone, and is one commit on the branch; the band is then empty and ready for a fresh Measure.
  - Benchmark Cases lists the Benchmark's Cases with whether each is ready or what it still needs; at the full width it is a table, with the commit each starts from, its Grader and the grade its Reference Run got. Each Case, in the table and in the narrow list, shows a one-line summary of how it is graded: the first line of what a good result is for a judge, the command for a command Grader, the field for an Output Field Grader, cut short, with the whole text as a tooltip. There is no way to write a Case by hand: a Case is a Reference Run kept (see Run mode below). Clicking a Case opens it in the same band, in place of the list (All Benchmark Cases goes back), to follow that one Benchmark Case across versions: what its Reference Run did and was graded (shown as a reference only; a verdict never rests on it), its Operator Questions and Answers, then every Measurement's Trials on it, newest first, each with the version it measured, what its Trials scored, and a note when it is left out of Comparisons on that Case (the criteria changed since) or when the Case was excluded from that Measurement because the Workflow could not be given its Run Inputs. Below are its criteria (for a judge, the box labelled What a good result is), which can be changed (the Measurements made before are then left out of Comparisons on that Case), and Delete Benchmark Case, which removes the Case from the branch and from later Measurements. Delete Benchmark, at the foot of the band, removes the whole Benchmark after asking.
  - Settings holds the Benchmark's judges (for every Judge Grader Case at once), its Simulated Operator (the Model Profile that answers the Operator Questions of its Trials as a person would, briefed with the questions and Answers of the Case's Reference Run; needed when a Step of the Workflow may ask, and a Measurement is refused without it) and its Trial Confinement. It says that each Benchmark Case keeps its own criteria, to read or change by opening the Case. Everything is saved at once as a commit on the branch `telemachus/benchmarks`, which leaves the Designer's working copy and branches alone: there is nothing to commit.
  - A message in the messages sign says where the Benchmarks are kept: the branch `telemachus/benchmarks`, shared with the Workspace's remote, or on this machine only when it has none. It also says how many Benchmark Cases are not shared and how many came from teammates. Opening Benchmark mode fetches that branch (and no other); a teammate's Cases appear by themselves. Share pushes that branch and nothing else, only when clicked. Two copies that have diverged are combined by Telemachus; a Benchmark Case changed on both copies is settled with Choose copies, a sheet to choose which copy to keep, and Share waits for it. A Benchmark Case whose start commit is not on this machine is listed as Unavailable and skipped by a Measurement until the commit is fetched; one with no reference result on this machine says so and can still be measured. A link beside it explains sharing. Telemachus never merges or pushes anything else.
  - Measure opens the Measure sheet: the choices on the left, and on the right the Trials in all, what the run could detect, the cost estimate, what of the Setup is not committed and the Grader check. It starts a Measurement of the Workflow as its files are now, committed or not, or as the commit chosen in the Setup from choice has them. A Measurement measures one Setup and gives no verdict. A Benchmark Case whose Run Inputs the Workflow of that Setup can't be given is listed as left out of the Measurement, not dropped silently; the others are measured. If none fits, nothing runs. With no Benchmark Case the button is disabled: freeze a Reference Run first. The Keep Trial detail checkbox keeps each Trial's own Run record and repository, to open from the report; without it only the summary of each graded Trial is kept.
  - Compare sets two stored Measurements of the same Workflow's Benchmark side by side, and gives a verdict, with the Margin and Guardrails chosen then. Compare with, between two Measurements, opens it with those two; Compare with previous, on a report, opens it with that one and the one before.
  - A Measurement's report starts with its mean grade, cost and time, then says first which Benchmark Cases every Trial passed (too easy to tell Workflows apart) or failed. A Comparison's Show Workflows switch splits the view into the two Workflows as they were measured, with the Steps that differ marked when both are the same Workflow.
- Run mode is where Runs are started, watched and reviewed. It can't be opened without a Workflow that is open and free of problems. A Run uses the saved file, so save first. To make a Benchmark Case, start the Run as a Reference Run: the start sheet has a Reference Run switch (Start as Reference Run beside the start button does the same for any Workflow) that asks for the criteria, the kind of Grader and its fields, written before the Run starts. For a judge the box is labelled What a good result is: the judge grades against it. The judge kind is greyed out, with the reason in the messages sign, while the Workflow's Benchmark names no judge. The Run goes on exactly as any other. When it succeeds or fails it is graded against its own worktree, and its Run view offers Freeze or discard…: the grade and the Grader's reasoning, the criteria (which can be changed and graded again), the Designer's own grade (a Calibration Label) and Freeze or Discard. Once frozen, the Run view says Frozen as Benchmark Case and shows the criteria it was frozen with, read-only; the Case's current criteria are changed in Benchmark mode, which a button there opens. Freezing writes the Case onto the Benchmark of the Workflow, on the branch `telemachus/benchmarks`; Reference Runs not yet frozen or discarded are listed in the Runs band; deleting one from the Run history warns that it will be lost as a Benchmark Case. Only Reference Runs are ever graded.

## The Workflow switcher

- The open Workflow's name is the first part of the mode switch, at the foot of the window, in every mode; with none open it reads "Open a Workflow". A dot beside the name means unsaved edits, and "has problems" means it can't run yet. Click it, or press Ctrl+K (Cmd+K on a Mac), to open the switcher. It is the one place to open or create a Workflow.
- It lists the Workspace's Workflows, the open one marked "open". Type to narrow the list, then click one, or move with the arrow keys and press Enter. Esc closes it. Choosing the open Workflow again goes back to it: in Run mode from a Run to the Workflow and its start button, in Benchmark mode to the Workflow with every band closed.
- With unsaved edits, opening another Workflow asks first: **Discard and open** drops them, **Cancel** keeps them. Creating one asks the same way. Save first to keep them.
- To make one, choose **Create a new Workflow** at the end of the list (a name typed in the search is carried over), give its **New Workflow name**, choose what it starts from under **Start from**, and press **Create**. It is saved at once and opens in Builder mode. With **Blank**, the default, it starts with one Step, `step-1`. Any other choice is a copy of a Workflow Template: an ordinary Workflow with its Steps laid out on the canvas, valid and ready for a Draft Run, with no tie back to the Workflow Template, so changing it later never changes yours. Its Steps use the Workspace's default Model Profile and declare no skills or tools. Leave the name empty to take the Workflow Template's own name. Each choice shows when to use it, and choosing a Workflow Template draws its graph beside the choices, so you can see its shape before you press **Create**. **Back** returns to the list.
- With no Workflow open, the canvas offers **Open a Workflow** and **Create a new Workflow**, which open the switcher on its list or on the form for a new Workflow.
- The Workflow Templates, and when to recommend each:
  - **Sequential pipeline**: gather, then analyse, then report. For fixed, known work that always runs in the same order. It has no branching.
  - **Review loop**: draft, then review, then finish. For work whose quality is judged by reading it and redone until it passes. The reviewer declares a `verdict` of `pass` or `revise`, which decides the route, and repeats the `draft`. `pass` hands on only the `draft` to `finish`; `revise` hands `draft` and `feedback` back to the draft Step. A person approves before `finish`. Nothing caps the loop: the reviewer's instruction should state plainly when to pass, and the Operator can stop a Run that never does.
  - **Router**: classify, then billing, technical or general, then respond. For work where each request goes to one specialist and its kind can be read from the request. The categories are examples to rename.
    Each asks for a Run Input (`request`, or `brief` for the Review loop) that the first Step receives. If a Designer says what they are building, recommend the one whose shape fits, and say they may adapt it freely.
- A file that isn't a valid Workflow can't be edited in Telemachus. Its problems are shown; fix the file in a text editor and it reloads.

## The canvas

- Each Step is a box showing its name and its model, and, once unfolded, its skills and tools. Drag a box to move it. Where it sits is saved with the Workflow and has no effect on Runs.
- To join two Steps with a Transition, drag from the dot on one Step's right side to the dot on another Step's left side. Both dots sit at the middle of the Step's title, so Steps whose tops line up get level Transitions.
- Transitions are drawn as smooth curves that keep clear of Steps, forward or back; one that has to get round a Step runs in wide rounded bends. Lines never lie along one another, and where two cross, one hops over the other with a small bump. Steps never overlap: a Step you drop on another is moved to the nearest free spot.
- Steps snap to the canvas grid when moved or dropped, and every Step is a whole number of grid cells high, so Steps can be lined up by their edges or centres.
- Every Step starts folded to its name and model, all the same height. The small arrow at the right of its title unfolds it to show its skills and tools, and folds it again. The button among the zoom controls unfolds or folds every Step. This is only how the canvas is drawn: it is kept in this browser, not in the Workflow.
- Click a Step or a Transition to open its settings in the **Outline** band. Click empty canvas to select nothing.
- To select more than one Step, hold Shift or Command (Ctrl on Windows) while clicking, or drag a box with Shift held. The **Outline** then lists them, and lets them share a context (see "Context Bounds").
- To remove the selected Step or Transition, press Delete or Backspace. Removing a Step removes its Transitions too.
- The buttons in the canvas's corner are **Zoom In**, **Zoom Out** and **Fit View**.

## The Inventory band

It holds what can be put on the canvas. Hover over a skill or tool to see what it is.

- **New Step**: click it, or drag it onto the canvas. It is there only while a Workflow is open. The new Step gets the Workspace's default Model Profile. With no Model Profiles yet, no Step is added: the settings view opens so you can make one first.
- **Skills**: the Workspace's skills. Drag one onto a Step. The Step splits in two while you drag (an unfolded one only in its skills area): drop on **Required** for a Required Skill (loaded before the Step begins) or **Available** for an Available Skill (loaded only if the Step asks for it). Dropped elsewhere on an unfolded Step it is Required. To switch, drag it again onto the other half. Click a skill, rather than dragging it, to edit it in the Outline (see "Skill settings" below).
- **New skill**: makes a skill. Give its **Name** (lowercase letters, digits and hyphens), **Description** and **Location** (one of the Workspace's three known skills folders), then press **Create**. It opens in the **Outline** at once, ready to use on a Step.
- **Built-in tools**: **Files: read**, **Files: read & write** and **Shell**. Drag one onto a Step.
- One group for each of the Workspace's MCP servers, holding its tools. Drag a tool onto a Step. A server that needs setup or has failed is listed with its state and offers no tools.
- A skill or tool dropped on empty canvas makes a new Step that has it.

MCP servers are added in the Workspace's own files, not in Telemachus. A skill can also be made and edited here, in Telemachus (see "Skill settings" below).

## The Outline band

- It lists everything in the open Workflow: the Workflow itself, then under **Steps and Transitions** each Step with the Transitions out of it, then its **Context Bounds**, if it has any. Each item says what it is.
- What is selected is open in the list, with its settings under its name. Clicking an item here selects it on the canvas too, and selecting something on the canvas opens it here. Only one is open at a time; click its name to close it.
- With nothing selected, the Workflow's own settings are open.
- Several Steps selected together, or a skill clicked in the Inventory, are shown above the list, as they have no place of their own in it.

## Step settings

Click a Step; its settings open under its name in the **Outline**.

- **Step name**: renaming the Step keeps its Transitions.
- **Instruction**: what the Step should do.
- **Model Profile**: the model it runs on, picked by name. Each choice reads like "fast — Copilot · gpt-5-mini": the Model Profile's name, its Provider and its model. One that can't be used on this machine is marked with a warning, and the reason is shown under the field once it is picked; the Workflow can't run until that is fixed. **＋ New Model Profile…**, the last choice, opens the settings view to make one.
- **Skills** lists its skills, each **Required** or **Available**. Skills are added by dragging from the Inventory and removed with the × beside them (**Remove skill {name}**).
- **Tools** lists its tools, also added by dragging. The × removes one: **Remove tool {server}: {tool}**, **Remove tool Files** or **Remove tool Shell**.
- **Operator Questions**: press it to let the Step ask the Operator and wait for the answer; press again to stop that. Each answer costs a Turn.
- **File path patterns (one per line)**: shown when the Step has a files tool. It limits which files those tools reach, as globs from the top of the Run's worktree; `**` is everything. It does not limit the shell tool.
- **Output**: what the Step hands on. With no fields it is free text. **Add field** declares a value the Step must give; a declared field is always checked. Click a field's line to open it: **Name** (letters, digits, `_` and `-`, not starting with a digit or `-`), **Type** (**Text**, **Number**, **Yes/no**, **Choice** or **List**), **What goes here** (told to the model) and **Required**. A **Choice** has options, added with **Add option**. For a **List**, **Items are** **Text** or **Fields**; with **Fields**, **Add item field** declares what each item holds, one level only. **Move up**, **Move down** and **Remove field** change the list.
- **Next Step**: shown when two or more Transitions leave the Step. **Decided by** picks a required **Choice** or **Yes/no** field, and the list under it says which Step each value leads to. Every value leads to exactly one Step; several values may lead to the same one. With no field that can decide, **Create decision field** adds one with an option per Step.

## Model Profiles and Connections

A Model Profile is a name the Workspace gives to one model of one Provider. Steps and the Guide pick one by name. A Connection is what this machine needs to reach a Provider. Both are in the settings view: press the gear, **Settings**. **Close settings**, or Esc, closes it.

**Model Profiles (this Workspace, committed)** lists the Model Profiles, kept in `.telemachus/model-profiles.yaml` to commit with the Workflows. Each shows how many Steps use it, whether it can be used on this machine and if not why. Changes are written at once, without a Workflow's **Save**, except to one not saved yet.

- **New Model Profile** adds one: give its **Model Profile name** (any text, unique without regard to case), **Model provider** and **Model**, then press **Add Model Profile**. Choose **Other…** to type a model the list lacks under **Model name**; a Provider with no list shows only **Model name**. One Provider that can't be used yet is greyed out with the reason. **Refresh** reloads the Providers.
- **Edit** changes one: **Save Model Profile** keeps the change, **Cancel** drops it. Renaming it renames it on every Step of every Workflow that uses it. Pointing it at another model changes every Step that uses it.
- **Make default** makes it the one new Steps get. The current one is marked **Default**.
- **Delete** removes one no Step uses. While Steps use it, it is refused and lists them.
- Deleting, renaming or pointing one elsewhere is refused while a Workflow file isn't valid YAML (a merge conflict, say), naming the file to fix first.
- One marked **Not saved yet** was made from a Workflow file's own Provider and model. It is written, with any change made to it here, when a Workflow that uses it is saved; closing Telemachus before that drops the change. **Make default** writes it at once.

**Connections (this machine only)** shows each Provider: whether it is ready and if not why, and for each key or token where it was found (the shell, or the Workspace's `.env` file). Keys and tokens can't be typed here. The values that are not secret can: Copilot's `GH_HOST` (a business or enterprise sign-in), Ollama's `OLLAMA_BASE_URL`, and Azure OpenAI's `AZURE_OPENAI_API_INSTANCE_NAME` and `AZURE_OPENAI_API_VERSION`. Type one and press that Provider's save button, such as **Save Copilot Connection**; empty it and save to remove it. They are kept in `~/.telemachus/settings.json` for every Workspace on this machine, and take effect at once. A value set in the shell wins over a saved one, which wins over `.env`. A subscription Provider's token is optional: its own sign-in is used without it. **Check again** asks the Providers once more, for instance after signing in.

## Skill settings

Click a skill in the Inventory; it opens at the top of the **Outline** for editing, separate from any open Workflow.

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

Click a Transition; its settings open under its name in the **Outline**.

- **Taken when**: if it is the only Transition out of its Step, it is always taken. Otherwise tick the values of the deciding field that take it; ticking a value moves it from any other Transition. On the canvas each branch carries a small chip with its values (hover it to see the deciding field).
- **Before it is taken**: tick **Operator approval** to have the Run wait for the Operator to approve the Step's Output. It is the only Guard, and it is asked only when this Transition is the one taken. The canvas labels it "Needs approval".
- **Handed on**: the Output fields the Step it leads to receives. Out of a branching Step there is a tick box per field, all ticked to start with; untick a field, the deciding one included, to keep it from that Step. The choice is what that Step may read, whichever Transition the Run takes. A ticked field must be filled in when this Transition is taken, even if it is optional, unless every box is ticked; so make a field only one branch needs optional. A field added to the Step starts ticked, and a renamed one keeps its tick. With nothing ticked, a warning shows here and in the messages sign; saving and running still work. There are no boxes when the Step has only one Transition, or when both Steps are in one Context Bound: everything is available then, and a choice already made is kept in the file. While a Run waits for **Operator approval**, the whole Output is shown and the fields handed on are marked.

To change which Steps a Transition joins, remove it and drag a new one.

## Context Bounds

A Context Bound is a set of connected Steps that share one model context. Builder mode draws a soft outline that wraps all its Steps as one rounded shape, and moves it with them. A Step that is not in the bound is never inside the outline: if you drop or drag one there, it is moved to the nearest free spot.

- To make one, select two or more Steps joined by Transitions (see "The canvas") and choose **Share context** in the **Outline**. It is shown once more than one Step is selected, and is disabled, with the reason beside it, when the selected Steps are not joined by Transitions between them, use different Providers, or when one is already in a bound. A Step can be in only one bound.
- To add a Step to a bound, first join it by a Transition to one of the bound's Steps. Then either click the Step and choose **Add to Context Bound** under Context, or select the bound and pick it under **Add Step**.
- Click the outline to select the bound: its line turns darker. The **Outline** band then shows its **Bound name**, which is optional and shown as a tag above the outline, and **Delete Context Bound**. Deleting a bound leaves its Steps and Transitions as they are.
- A single Step's settings show its bound under Context, or, when it is in none, how to share one. **Remove from Context Bound** takes just that Step out. A bound left with one Step is removed.
- Removing a Step or a Transition can leave a bound's Steps no longer joined. The bound is then split into its joined pieces, a piece left with one Step is removed, and a message in the messages sign says what changed.
- All Steps of a bound must use the same Provider: Steps that use different ones can't share a context or join a bound, and changing the Provider of a Step already in one gives the Workflow a problem. A Step whose model differs from that of the Step before it in the bound is marked with a warning sign in the top right corner of the bound's outline (click it to read the warning) and warned about in the messages sign while its settings are open, because it re-reads the whole context.
- A Transition into a bound from a Step outside it is labelled "Starts a fresh context": the Step it enters inherits nothing.
- A long bound can outgrow the model's context window. Claude Code and Copilot compact their own context, and the Run panel notes each compaction because the model may have lost detail. An API Provider can't compact, so the Run fails and says which bound and Step outgrew the model; split the bound or use a model with a larger window.

## Workflow settings

Open the **Outline**: the Workflow is its first item. If something else is open there, click the Workflow's name, or empty canvas.

- **Name**: the Workflow's name. Changing it does not rename the file.
- **Step limits**: one value each, which every Step gets for itself.
- **Maximum attempts**: how many times in a row a Step may fail a check before the Run pauses for the Operator, who can resume it with a fresh set. 3 unless changed. A rejection by the Operator does not count.
- **Maximum Turns**: how many Turns a Step may take to produce its Output before the Run fails. 25 unless changed. Press **Unlimited** for no limit, and again to go back.
- **Run Inputs**: values asked for before a Run starts. Only the first Step receives them. **Add Run Input** makes one, with its **Input name** (letters, digits, `_` and `-`, not starting with a digit or `-`), **Input type** (**Text**, **Number** or **Yes/no**), **Input description** and **Required**. **Remove Input {name}** takes it off.

## Only in the YAML file

The editor has no control for these. Edit `.telemachus/workflows/<name>.yaml` in a text editor:

- Which Step is first. A Run starts at the first Step in the file's `steps` list, so move that Step to the top of the list. New Steps are added at the end.
- The file's name.

Everything else a Workflow declares has a control above. When the editor saves a changed Workflow it rewrites the file, so comments in it are lost.

## Designing a Workflow

- Make a Step for each piece of work you want to check, measure or give different tools or a different model. Its **Instruction** should say what to produce.
- A Step doesn't see the whole Run. It has the Workspace's AGENTS.md, its own instruction and skills, the latest Output of every Step with a Transition into it and, for the first Step, the Run Inputs. A Step in a Context Bound also remembers what the earlier Steps of its bound did. Ask for what changes between Runs as Run Inputs.
- Steps that must build on each other's work, such as plan, then implement, then check, can share a Context Bound (see "Context Bounds"). Each Step still has its own instruction, tools, Output and Guards, but a Step in the bound continues from everything the earlier Steps of it read, did and said, instead of only their Outputs, so it needn't read the same files again. It is given only its own tools, and the Outputs of Steps inside the bound are not sent again. Entering the bound from outside starts a fresh context. It works on every Provider, but every Step of one bound must use the same one; changing the model within it is allowed and warned about. On Claude Code and Copilot, a Step with the same model as the Step before it continues that Step's session rather than reading the context again. Operator Answers given in the bound reach its later Steps, so keep a Step that asks for something sensitive outside it.
- A Step with no Transition leaving it ends the Run. With one, the Run moves on to it.
- To branch, draw several Transitions from one Step. Exactly one is taken. In that Step's **Next Step**, set **Decided by** and send each value to a Step, and say in the field's **What goes here** when to give which value.
- To loop, draw a Transition back to an earlier Step, usually as one branch. Some path out of the loop must reach a Step that ends the Run.
- Declare Output fields where a later Step or a branch relies on a value. An Output that does not match sends the Step back, told why, and one that keeps failing pauses the Run once **Maximum attempts** is reached. Use **Operator approval** where a person must agree first; a rejection sends the Step back with the comment. A model saying it is done is never a Guard.
- Give each Step only the skills and tools it needs. Use a Required Skill for what it must always follow and an Available Skill for what it needs sometimes. **Shell** can run any command, so give it with care.
- Commit the Workflow's file, and the file of every skill its Steps use, with git before Runs you want to compare. A Run with uncommitted changes in either is a Draft Run and is left out of performance comparisons.

## The Guide panel

This is you, in a panel down the right side of the screen. The **Guide** tab on the right edge shows it, the › button at its top hides it, and dragging its left edge resizes it. **Guide Model Profile** picks the Model Profile you answer through; the browser remembers it. One that can't be used on this machine can't be picked, and until one is picked it is the first that can be used. **＋ New Model Profile…** there makes a new one. The Designer types in the box at the bottom and presses **Send**, or Enter (Shift+Enter makes a new line). Your answer appears as you write it; while it does, **Stop** ends it and what had been written stays. When an answer fails, the error goes to the messages sign, with Try again beside it. The conversation ends when the Designer opens a different Workflow or reloads the page.
