# 05: One view for every Run, and fewer repeats in both modes

**What to build:** Strip what Builder mode and Run mode say twice. This replaces 01's "A finished Run opened from history looks as before" and 02's "opening the Run again from history shows its full record".

**Blocked by:** 04

**Status:** resolved

- [x] Every **Run**, past or going, is the graph with the Run panel beside it. The report under the graph is gone; a **Step**'s **Output** is in its panel section when the last reply does not already show it, and figures are in the Performance band.
- [x] The Performance band lists each **Step** once, with its figures and what it ran, and shows "Problems" only when there are some.
- [x] "Pending approvals" shows only while a **Run** waits for one, and the pause note is left out when an approval or a question already says why.
- [x] A **Transition**'s **Guard** is picked from one list. The **Operator Questions** and **Context Bound** notes in a **Step**'s settings are shorter, and each **Run Input** takes less room.
- [x] A **Context Bound**'s warnings are a sign inside its box's corner that opens on click, instead of a box that overlapped the border.
- [x] A **Workflow**'s problems are the same sign, in red, and a **Transition** with a problem is marked without the message written on it.
- [x] The Performance band keeps following a **Run** that is approved, rejected, resumed or cancelled while it is open.
