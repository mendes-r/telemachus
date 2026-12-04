# Builder mode: build a Step by its anatomy

## Problem Statement

Builder mode's right-hand panels hold a lot of text and don't teach what a Workflow is made of. The Step panel is one flat form in which the instruction, every skill twice, every MCP tool, the Output schema, limits and Evals all look equally important. The Inventory prints full descriptions and paths. A Designer building their first Workflow can't see that a Step is a model with an instruction, to which skills and Tools are attached.

## Solution

One panel that follows the selection, and a Step presented the same way in the panel and on the canvas: the **body** (model and instruction), then its **Skills**, then its **Tools**. Everything else is folded away until needed.

The primary reader is a Designer building their first Workflow, who knows what a model and a tool are but not Telemachus's terms. Experts still reach everything, at most one click deeper.

"Body" is a way of explaining the layout. It is not a glossary term and never appears on screen.

## Scope

- Builder mode only. Run mode panels are unchanged, though its read-only graph uses the same Step box.
- UI only: no change to the engine or the Workflow file.

## Design

### One panel

The Workflows, Inventory and Details bands become one panel, about 360px wide. It opens when a Step or Transition is selected, stays open while the selection changes, and can be collapsed to a thin edge.

| Selection | The panel shows |
| --- | --- |
| Nothing | Workflow name, Run Inputs, Add Step, Workspace |
| Step | The Step's anatomy |
| Transition | Its Guard |

The Workflow list, including creating a Workflow, moves to a switcher beside the Workflow name, top left. Validation problems and a file that isn't a valid Workflow are still reported in the panel.

### Step panel

Always visible, in this order:

1. **Body:** Name (the Step id), model (provider and name), instruction.
2. **Skills:** only those attached, plus `[+]`.
3. **Tools:** only those attached, plus `[+]`.

Below them are closed sections, each with a one-line summary of its value:

- **Output:** text, or JSON with the schema in a raw text box.
- **Reads:** earlier Outputs read by name.
- **Limits:** maximum attempts, maximum Turns, what happens when attempts run out.
- **Evals**

A section with a validation problem opens itself.

### Skills

- Each skill appears once, with a switch: **Always loaded** (Required Skill) or **On demand** (Available Skill). A newly added skill is Always loaded.
- A skill with Skill Scripts carries a "has scripts · trusted code" marker, on its row and in the picker. Opening the row lists the scripts and explains the trust: they run without the shell Tool, and file path limits don't apply to them.
- Skill Scripts appear nowhere else. They are not Tools.
- A skill that is attached but missing from the Inventory, or in conflict, is marked on its row and can be removed.

### Tools

One list holding MCP tools (labelled with their server), file access (**Read files** or **Read and write**, with path limits) and **Shell**. All are added through the same `[+]`. A tool missing from the Inventory is marked and can be removed.

### Pickers

`[+]` opens a searchable picker. Each row shows a name and one line; opening it shows the full description, skill contents and file path. Conflicts, and MCP servers that need setup or failed, show on the affected rows with the reason.

### Workspace (nothing selected)

Lists the AGENTS.md files that make up the Workspace Context. Inventory conflicts and problems show as a count that opens to the details. The Inventory updates live, here and in the pickers.

### Transition panel

One three-way choice: **None**, **Output matches its schema**, **Operator approval**.

### Adding a Step

- An **Add Step** button on the canvas and in the panel.
- Dragging from a Step's output dot into empty space creates a Step and the Transition to it.

Dragging Resources from the Inventory onto the canvas is removed.

A new Step shows the same anatomy as any other, with an empty instruction (a validation problem until filled) and one short hint in each empty slot. There is no wizard.

### Step box on the canvas

- Name and model together at the top.
- Below, skills and Tools as small labelled chips. Long lists collapse to "+N"; an empty row is hidden.
- A skill chip with Skill Scripts carries a small marker.
- In Builder mode, clicking a chip row opens that part of the panel.

### Words

Keep the glossary's nouns: Step, Skill, Tool, Transition, Guard, Output, Eval. Use plain field labels. Remove explanatory paragraphs; help appears only in empty slots and in opened rows.

## Testing

No engine changes, so no engine tests. The Playwright smoke tests are updated for the new controls and extended to cover: building a Step by adding a skill and a Tool through the pickers, switching a skill to On demand, adding a Step from an output dot, and setting a Guard. Everything stays reachable by keyboard; Add Step is the keyboard route to what dragging from an output dot does.

## Out of Scope

- Run mode panels.
- A visual field builder for the Output schema.
- Any change to how Skill Scripts run (see [ADR 0006](../adr/0006-skill-scripts-are-trusted-code.md)).
