# 01: Operator chat with a Step during a Run

**What to build:** Today the **Operator** only acts on a **Run** at an approval **Guard** (approve, or reject with a comment) or by cancelling it. The Operator should also be able to talk to a **Step** while it is active: answer a question the **Step** asks, or steer it before it hands on its **Output**. Must-have, but not part of the subscription **Providers** change; it needs its own grilling session first.

**Blocked by:** none (easier once the Claude Code and Copilot **Providers** exist, since both keep a session the Step could resume)

**Status:** future, needs design

## Open questions for the grilling session

- Who may chat with a **Step**: only the **Operator** who started the **Run**, or any **Operator** or **Designer** watching it?
- Can a **Step** ask the Operator a question and wait, or can the Operator only interject? Does a waiting **Step** pause the **Run** like an approval **Guard** does?
- Do Operator messages count against the **Step**'s Turn limit, and are they shown in its measured Turns?
- Is the conversation part of what later **Steps** can read, or only the **Output**?
- How is a chatted **Run** compared in Performance with one that ran without help? Is it marked, like a **Draft Run**?
- Does an **Eval** see the conversation?
- What does the glossary call it? "Chat" overloads the sense of **Turn** that the glossary rules out.
