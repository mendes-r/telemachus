# 06: Run graph with Step statuses

**What to build:** The selected **Run**'s centre view starts with a read-only copy of its **Workflow** graph, built by reusing the Builder canvas in a non-editable mode. Each **Step** shows its status (not started, running, waiting for approval, succeeded, failed) with the status colour, an icon and a text label. The existing Run details (events, model activity, failed attempts, Eval scores, skills loaded, Outputs, changes) follow below. Clicking a Step filters those details to that Step. Clicking it again, or clicking empty canvas, clears the filter.

**Blocked by:** 04: Run mode dock

**Status:** done

- [ ] The graph matches the Workflow's Steps and Transitions and can't be edited
- [ ] Every Step shows its status by colour, icon and text label, and updates as the Run progresses
- [ ] Clicking a Step filters the details below; clicking it again or empty canvas clears the filter
- [ ] The existing smoke tests and `npm run check` pass
