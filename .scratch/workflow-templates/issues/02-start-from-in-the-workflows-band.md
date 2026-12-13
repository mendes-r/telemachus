# 02: Start from, in the Workflows band

**What to build:** A **Start from** choice in the **Workflows** dock band, beside **New Workflow name**: **Blank** (default), then each **Workflow Template** with its when-to-use line and a small preview of its graph. **Create** uses the choice. Teach the **Guide** about it.

Blocked by 01.

**Criteria:**

- [ ] **Start from** lists Blank first and selected, then the three Workflow Templates with description and graph preview.
- [ ] Creating from a Workflow Template opens the new Workflow with its Steps laid out on the canvas.
- [ ] `guide-know-how.md` describes **Start from** and when to use each Workflow Template; `guide-know-how.test.ts` passes.
- [ ] No UI text claims the Workflow Templates are "enterprise-tested".
- [ ] An e2e test picks **Review loop**, presses **Create** and sees its Steps.
- [ ] `npm run check` and `npm run test:e2e` pass.

**Status:** ready-for-agent
