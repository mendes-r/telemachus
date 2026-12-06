# 01: A panel beside the graph that follows a Run Step by Step

**What to build:** In Run mode, a 240px panel on the right follows a running or paused **Run** like a live chat: one section per visit to a **Step** with the model's reply, a short preview of its reasoning, one line per skill, tool or MCP call, and what the Run is waiting on from the **Operator**.

**Blocked by:** None

**Status:** resolved

- [x] The panel is on the right, 240px wide, follows the newest text unless the Operator scrolls up, and then offers "Jump to latest".
- [x] It can be hidden to a strip, and reopens when an **Operator Question** or an approval is waiting.
- [x] It appears for running and paused **Runs**, and stays when a watched Run finishes. A finished Run opened from history looks as before.
- [x] A finished visit collapses to the Step's name and reopens on click; a failed or cancelled one stays open. Clicking a Step on the graph jumps to its section.
- [x] Reasoning shows as the last few faded lines, goes away when the reply or a call starts, and is never saved or traced.
- [x] Reasoning costs nothing extra: Claude Code is only asked to show summaries; other Providers show what they already send.
- [x] Each skill, tool or MCP call is one line with an icon and a name; a refused or failed one has its own icon.
- [x] Questions are answered and Outputs approved at the bottom of the panel. Cancel, Resume and the Answering switch stay in the action bar.
- [x] While the panel shows, "Model activity", the Step list, the question block and the pending approval block are not in the main area.
