# Run panel: read a Run as easily as a chat

Status: ready-for-agent

## Problem Statement

An **Operator** following a **Run** in the **Run panel** can't comfortably read what its **Steps** say and do. Models often write their **Output** as raw JSON, so line breaks show as `\n` and tabs as `\t`, in the panel and in the Performance band. Markdown shows as plain characters. Tool calls show only a tool's name. The model's reasoning is cut to three lines and vanishes as soon as the model does anything else. When a **Step** asks an **Operator Question** whose best **Answer** is a screenshot, there is no way to give one. The panel is narrow and cramped beside the chat in VS Code that Operators are used to.

## Solution

The **Run panel** becomes a comfortable reading view. Text is drawn as Markdown, **Output Fields** by name with real line breaks, and tool calls as lines that open to their details. Reasoning can be read in full as it streams, then folds to one line that opens again. An **Answer** can hold images, by drag, paste or a file button. The panel is still not a chat: the **Operator** cannot speak unasked.

## User Stories

1. As an Operator, I want line breaks and tabs in a model's text shown as such, so that I can read it.
2. As an Operator, I want a reply that is a set of fields shown by field name, so that I don't have to read JSON.
3. As an Operator, I want fields the model writes in both its reply and its Output shown once, so that I don't read them twice.
4. As an Operator, I want a backslash the model meant, as in code or a Windows path, left alone, so that nothing is corrupted.
5. As an Operator, I want headings, lists, tables and code drawn as Markdown, so that the structure is visible.
6. As an Operator, I want to copy a block of code, so that I can use it elsewhere.
7. As an Operator, I want HTML in a model's text never run and its images never loaded, so that following a Run is safe and private.
8. As an Operator, I want to see what each tool call was about, so that I can follow the work without opening it.
9. As an Operator, I want to open a tool call to what it was given and answered, so that I can check it.
10. As an Operator, I want calls that worked folded together, so that they don't bury what the model says.
11. As an Operator, I want a failed or refused call always in view, so that I don't miss it.
12. As an Operator, I want each Step's status beside its name, and the name in view while I scroll, so that I know where I am.
13. As an Operator, I want the newest Step to stay open after its Output, so that I can finish reading it.
14. As an Operator, I want nothing to close while I read back, so that the text doesn't move under my eyes.
15. As an Operator, I want to know which Step a branch went to, which value took it there and which Output Fields were handed on, so that I understand the path.
16. As an Operator, I want to read the model's reasoning in full while it streams, so that I can follow how it thinks.
17. As an Operator, I want reasoning to fold to one line when the model moves on, so that it doesn't crowd what follows.
18. As an Operator, I want to open folded reasoning again while I stay on the Run, so that I can go back to it.
19. As an Operator, I want approving, rejecting or resuming to leave the reasoning I have seen in place, so that my own action doesn't take it away.
20. As a Designer, I want reasoning never saved, so that Run records stay small and hold only what happened.
21. As an Operator, I want reasoning from Copilot models too, so that my Provider doesn't decide what I can follow.
22. As a Designer, I want showing reasoning never to change how much a model thinks or costs, so that Performance stays comparable.
23. As an Operator, I want to drag, paste or pick images into my Answer, so that I can show what I mean.
24. As an Operator, I want to see and remove each image before sending, so that I send only what I intend.
25. As an Operator, I want to answer with an image alone, so that I don't have to write text for the sake of it.
26. As an Operator, I want an image that is too large or of the wrong kind refused with the reason, so that I can fix it.
27. As an Operator, I want attaching disabled with the reason when the model can't see images, so that I don't try in vain.
28. As an Operator, I want a refused image never to fail the Run, so that a screenshot doesn't cost me the work done.
29. As an Operator, I want the feed to say when the model was given my text without the image, so that I can answer differently next time.
30. As an Operator, I want a retry of the Step to be given my images again, so that I am not asked twice.
31. As a Designer, I want images never written to disk, the worktree or the Run's branch, so that nothing private is kept or committed.
32. As a Designer, I want an image read only by those who may read the Answer, so that the rules of a Workflow hold.
33. As a Designer, I want the Guide's answers drawn the same way, so that both panels feel like one product.
34. As someone using a keyboard or a screen reader, I want every fold, status, thumbnail and button reachable and named, so that I can do all of this too.

## Implementation Decisions

**Reading (delivered in ticket 01)**

- One set of components draws a model's text in the Run panel, the Performance band and the Guide. A text that is nothing but a set of fields, or a list of them, is drawn by field name; any other is Markdown. Escapes are never replaced in text: JSON is parsed instead.
- HTML in Markdown is shown as text, an image is named and not loaded, and only safe links are followed.
- An MCP tool's JSON answer is drawn as fields. A file's or command's is shown exactly as it is.

**Reasoning**

- It stays an event for those watching and is never kept in the Run record, a checkpoint, a trace or the server's memory. This confirms today's rule, so no ADR is needed.
- The page keeps the reasoning it has received, at its place in the feed, until it is reloaded or the Operator leaves the Run. A page opened later shows only what streams from then on.
- A Run's event stream is reopened after an approval, rejection or resume, and replays from the start without reasoning. What the page already holds must be put back at its place, matched by its position among the kept events.
- One block of reasoning is one stretch of the stream. It is open while it streams and one line, "Reasoning", once something else happens. A block the Operator opened or closed stays as they left it.
- Copilot sessions ask for concise reasoning summaries. The reasoning effort is not set. If summaries turn out to use more credits, or a model refuses the option, this is left out and the ticket says so.
- Nothing is asked of API Providers, because asking there can change what a model does or costs. What they send unasked is shown.

**Images in Answers**

- An Answer is text, images or both. An image belongs to the Answer in every rule: only the Step that asked reads it, during that visit, retries included, and the later Steps of its Context Bound through the context they share.
- Images are held in the engine's memory for as long as the Run is unfinished, pauses included. They are never written to the Run record, a checkpoint, a log, a trace or the worktree. The events, the checkpoint and the Context Bound's transcript hold only each image's id, type and size.
- After the Run finishes, or Telemachus restarts, the feed says how many images an Answer had. A Step that runs again without them is told that they are no longer available.
- Limits: PNG, JPEG, GIF or WebP, at most 5 images of 5 MB each. The type is read from the file's first bytes, not its name. The page and the engine both check, and the server bounds the size of the request.
- The host seam's tool result gains optional images. Claude Code and Copilot take them in the tool result. The API Providers whose tool messages hold only text are given them in a user message right after it.
- Copilot says which models can see. When it says a model can't, attaching is disabled with the reason. For any other Provider it is tried; if the Provider refuses the image, the same call is made once more with the text alone and a note that the image could not be read, and the feed says so.
- Anthropic's own limits on the size of a request still apply; a refusal over size is handled like any refused image.
- A **Simulated Operator** gives text only, so **Trials** are unchanged.
- ADR 0007 gains a note: an image grants nothing either. The glossary's **Answer** says it can hold images.

## Testing Decisions

- A good test drives what an Operator or a Provider would see: events in and feed out, a request in and what the model is given out. It does not look at component state.
- Seams, all existing: the engine's public surface with a scripted host or chat model; the pure feed derived from events; rendered components; the browser tests over the scripted server. No new seam.
- Reasoning: feed tests for place, folding and the reopened stream, and a test that the saved Run record holds none.
- Images: engine tests that the asking Step, its retry and its Context Bound are given the image and no other Step is, that nothing on disk holds its bytes, and that a refusing Provider still finishes the Run; one adapter test for each host; one browser test that drops an image and answers.
- Tests against real subscriptions stay opt-in and are run only when asked for.

## Out of Scope

- Speaking to a Step unasked (`.scratch/operator-chat`, ticket 08).
- Images in Run Inputs, rejection comments or the Guide.
- Keeping reasoning or images after a Run, and exporting them.
- Files that are not images.
- Colouring code by its syntax.
- Setting how much a model reasons.

## Further Notes

In this repository's own Run records, 40 replies held literal escapes. All were whole JSON replies, and 31 of them repeated the Step's Output exactly.
