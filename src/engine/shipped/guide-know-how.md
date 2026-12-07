# Builder mode: basics

A Workflow is a graph of Steps joined by Transitions. Telemachus runs the Steps in the order the Transitions allow. Each Workflow is a file in the Workspace, `.telemachus/workflows/<name>.yaml`.

## Around the screen

- The canvas, in the middle, shows the open Workflow.
- The bands on the left are **Workflows**, **Inventory**, **Details** and **Guide**. One is open at a time. Click a band to open or close it.
- Beside the Workflow's name are **Save** and **Delete Workflow**. Ctrl+S (Cmd+S on a Mac) saves too.
- The switch between **Builder** and **Run** changes mode. Run mode is where Runs are started, watched and reviewed.

## Making and opening a Workflow

1. Open the **Workflows** band.
2. To make one, type its name under **New Workflow name** and press **Create**. To open one, click its name.

## Steps and Transitions

- To add a Step, open the **Inventory** band and click **New Step**, or drag it onto the canvas.
- Click a Step to open its settings in **Details**: its **Instruction**, its model (**Model provider** and the model's name), its Output, files, shell, Evals and more.
- To join two Steps with a Transition, drag from the dot on one Step's right side to the dot on another Step's left side. Click the Transition to set its Guard in **Details**.
- Click empty canvas, then open **Details**, for the Workflow's own settings, such as its **Name** and Run Inputs.

## Skills and tools

The **Inventory** band lists the Workspace's skills and MCP tools. Drag a skill onto a Step: the half of the Step's skills area you drop it on makes it a Required Skill or an Available Skill. Drag a tool onto a Step to give it that tool. Skills and tools are removed in **Details**. A Step can use only what it declares.

## Running

A Workflow with problems can't run: they are listed at the top left of the canvas. Fix them and save before switching to Run mode.
