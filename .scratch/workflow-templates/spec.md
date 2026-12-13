# Workflow Templates

Decided in a design session on 2026-12-13. Term: **Workflow Template** in GLOSSARY.md. Patterns come from Victor Dibia, *Designing Multi-Agent Systems* (2025).

## Problem Statement

A **Designer** who opens **Builder mode** to make a new **Workflow** gets one placeholder **Step** and a blank canvas. They have to invent the graph themselves, though the shapes that work for multi-agent work are well known: a fixed sequence, a draft-and-review loop, a router that sends each request to one specialist. Nothing in Telemachus shows them these shapes or how to express them with **Output Fields**, **Transitions** and **Guards**, so each **Designer** rediscovers them, or builds something that leans on a model to decide what happens next, which Telemachus forbids.

## Solution

In the **Workflows** dock band, beside the name field, a **Start from** choice offers **Blank** (the default, today's behaviour) and three **Workflow Templates**: **Sequential pipeline**, **Review loop** and **Router**. Each shows a line on when to use it and a small preview of its graph. Pressing **Create** makes an ordinary **Workflow** that is a copy of the chosen **Workflow Template**, with no tie back to it, ready to adapt. The **Guide** knows the **Workflow Templates** and can recommend one.

Only patterns the graph expresses faithfully are shipped. No UI text claims they are "enterprise-tested": each says when to use it instead.

## User Stories

1. As a Designer, I want to choose what a new Workflow starts from next to its name, so that I don't have to build a known shape from one empty Step.
2. As a Designer, I want **Blank** to stay the default, so that creating a Workflow works as it did when I don't want a Workflow Template.
3. As a Designer, I want each Workflow Template to say in one line when to use it, so that I can pick the right one without knowing the pattern's name.
4. As a Designer, I want a small preview of each Workflow Template's graph before I create from it, so that I can see its shape.
5. As a Designer, I want a **Sequential pipeline** Workflow Template (gather, analyse, report), so that I can start fixed, known work that runs in order.
6. As a Designer, I want a **Review loop** Workflow Template (draft, review, finish), so that I can start work whose quality is judged by reading the result and redone until it passes.
7. As a Designer, I want the Review loop's reviewer to declare a `verdict` choice (`pass`/`revise`) that decides the route, so that I can see how an Output Field drives a Transition.
8. As a Designer, I want the Review loop's reviewer to hand `feedback` back to the drafting Step, so that each new draft can address it.
9. As a Designer, I want the Review loop to require Operator approval before `finish`, so that a person signs off before the work is final.
10. As a Designer, I want a **Router** Workflow Template (classify, then billing, technical or general, then respond), so that I can start work where each request goes to one specialist.
11. As a Designer, I want the Router's example to use concrete categories I can rename, so that the Workflow Template reads as a real case rather than placeholders.
12. As a Designer, I want each Workflow Template to declare its Run Input, so that the first Step already receives the request or brief it works on.
13. As a Designer, I want every Step of a new Workflow to use my Workspace's default Model Profile, so that it can run without me picking a model for each Step.
14. As a Designer, I want Steps created from a Workflow Template to declare no skills or MCP tools, so that nothing is assumed about my Workspace's Resources.
15. As a Designer, I want each Step to carry a real instruction describing its role, so that I edit a working starting point rather than write from nothing.
16. As a Designer, I want the new Workflow's canvas laid out as in the preview, so that I don't have to arrange the Steps.
17. As a Designer, I want the new Workflow to be valid with no problems as soon as it is created, so that I can start a Draft Run straight away.
18. As a Designer, I want an empty name to fall back to the Workflow Template's name, so that I can create without typing one.
19. As a Designer, I want a taken name to get the usual `-2` suffix, so that creating from the same Workflow Template twice never overwrites a Workflow.
20. As a Designer, I want a Workflow created from a Workflow Template to be an ordinary Workflow with no tie to it, so that upgrading Telemachus never changes it behind my back.
21. As a Designer, I want the saved Workflow file to hold only the Workflow, not the Workflow Template's description or source, so that my Workspace holds nothing Telemachus-specific beyond the Workflow.
22. As a Designer, I want to ask the Guide which Workflow Template fits what I'm building, so that I get a recommendation in my own terms.
23. As a Designer, I want the Guide to explain **Start from**, so that I can find it when I ask how to begin.
24. As an Operator, I want a Workflow made from a Workflow Template to run like any other, so that I don't need to know how it was made.
25. As a Designer, I want Workflows made from Workflow Templates measured and versioned like any other, so that I can compare my changes to them.

## Implementation Decisions

- **Workflow Templates are shipped files**, one YAML file per Workflow Template, shipped with the engine beside the Guide's know-how. Each holds an ordinary Workflow (canvas layout included) plus a when-to-use description and a source citation. Telemachus ships three; none comes from the Workspace.
- **Engine interface**, the one seam:
  - a new `listWorkflowTemplates()` returning each Workflow Template's id, name, description and Workflow (for the preview). The citation is not returned to the UI.
  - `createWorkflow(name, options?)` gains an optional Workflow Template id. Without it, creation is unchanged (one placeholder Step). With it, the Workflow Template's Workflow is copied, every Step's `model` is set to the Workspace default Model Profile (or left empty, as today, when there is none), the name is `name`, or the Workflow Template's name when `name` is blank, and the id is slugified with the usual `-2`, `-3` suffixes. The description and citation are never written. The Workflow is saved at once, as today.
  - An unknown Workflow Template id is refused; nothing is written.
- **Server**: the existing create route accepts the optional Workflow Template id and passes it through; a new read-only route lists Workflow Templates. Both stay behind the local-only rule (ADR 0013).
- **UI**: the Workflows dock band gets **Start from** (Blank, then each Workflow Template by name with its description and a small graph preview) beside **New Workflow name**. **Create** is unchanged otherwise.
- **The three Workflow Templates**:
  - **Sequential pipeline** (book Ch 2, 6, 14). Run Input `request` (text). `gather` → `analyse` → `report`, free-text Outputs, no branching, no Guard.
  - **Review loop** (book Ch 2 conditional workflow, Ch 1 and 7 writer/critic). Run Input `brief`. `draft` → `review`; `review` declares `verdict` (choice `pass`/`revise`, decides the route) and `feedback` (text). `review` → `draft` on `revise`; `review` → `finish` on `pass`, with an Operator approval Guard. No Context Bound: `draft` reads `feedback` through the Transition.
  - **Router** (book Ch 2 supervisor workflow). Run Input `request`. `classify` declares `category` (choice `billing`/`technical`/`other`, decides the route) → `billing`, `technical` or `general` (on `other`) → each into `respond`. Only one branch reaches `respond`, so no join is needed.
- **Defaults kept**: `maxAttempts` and `maxTurns` are left at the Workflow defaults.
- **Guide know-how**: describes **Start from** and each Workflow Template with when to use it, so the Guide can recommend one. The Guide still changes nothing.
- No ADR: copying instead of linking is cheap to reverse, and the rest follows ADRs 0003 and 0011.

## Testing Decisions

- Test external behaviour through the Engine interface against a fixture Workspace, as the existing creating-and-saving tests do; not the YAML loading or the copy internals.
- **Engine** (prior art: the "creating, saving and deleting Workflows" tests): every listed Workflow Template copies into a Workflow that is valid with no problems; Steps get the default Model Profile and declare no skills or MCP tools; the saved file has no description or citation; a blank name takes the Workflow Template's name and a taken one gets `-2`; an unknown id writes nothing; creation without a Workflow Template is unchanged.
- **Guide know-how** (prior art: `guide-know-how.test.ts`): the existing test catches a bold label such as **Start from** that Builder mode doesn't render.
- **e2e** (prior art: the Playwright specs): pick **Review loop** under **Start from**, press **Create**, see its Steps on the canvas.
- The HTTP routes are a pass-through, covered by the e2e test only.

## Out of Scope

- Workflow Templates from the Workspace or organisation, and saving a Workflow as a Workflow Template.
- Patterns the graph can't express: parallel fan-out and join (`.scratch/parallel-steps`), nested Workflows, and any pattern where a model picks the next Step (plan-based orchestration, handoff, AI-driven group chat).
- A Visit limit for loops: see `.scratch/visit-limit`.
- Warning about unsaved edits when creating another Workflow (an existing gap).
- Templates choosing Model Profiles, skills or MCP tools.

## Further Notes

- The Review loop has no cap on Visits: a reviewer that never passes loops until the Operator stops the Run. The reviewer's instruction should state its pass criteria plainly.
- The book never calls these patterns "enterprise-tested"; its production advice is to prefer fixed workflows and add autonomy only where they fail, which is what Telemachus enforces.
