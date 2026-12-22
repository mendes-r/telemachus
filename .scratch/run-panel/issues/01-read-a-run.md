# 01: A Run reads clearly in the Run panel and the Performance band

**What to build:** The **Operator** reads replies, questions, **Outputs** and tool calls as formatted text, with no `\n` or `\t` in sight, in a wider panel with room to breathe. The **Guide** reads the same way. Completes the former Output Fields ticket: labelled fields, and why a branch was taken.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] Text is Markdown; a set of fields is drawn by name with its line breaks, and once when the reply repeats the Output
- [x] HTML is never run and images in Markdown are never loaded
- [x] A tool call says what it was about and opens to its arguments and result; three or more that worked in a row are folded; a failed one is always in view
- [x] Each Step shows its status, the newest stays open, and nothing closes while the Operator reads back
- [x] After a branching Step the panel says where the Run went, the value that took it there and the Output Fields handed on
- [x] The Performance band shows Outputs and tool calls the same way
- [x] `npm run check` and `npm run test:e2e` pass
