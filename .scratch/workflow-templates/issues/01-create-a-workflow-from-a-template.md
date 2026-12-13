# 01: Create a Workflow from a Workflow Template (engine)

**What to build:** Ship the three **Workflow Templates** (Sequential pipeline, Review loop, Router) and let the engine list them and create a **Workflow** from one, as the spec describes. Server routes pass through.

**Criteria:**

- [ ] `listWorkflowTemplates()` returns id, name, description and Workflow for each of the three; the citation stays in the file.
- [ ] `createWorkflow(name, { template })` saves a copy that is valid with no problems, with the default Model Profile on every Step and no skills or MCP tools.
- [ ] The saved file holds no description or citation.
- [ ] A blank name takes the Workflow Template's name; a taken one gets `-2`.
- [ ] An unknown Workflow Template id is refused and writes nothing.
- [ ] Creating without a Workflow Template is unchanged.
- [ ] The create route accepts the Workflow Template id; a route lists Workflow Templates.
- [ ] `npm run check` passes.

**Status:** ready-for-agent
