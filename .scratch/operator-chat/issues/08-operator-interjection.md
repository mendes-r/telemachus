# 08: Operator interjection

**What to build:** The **Operator** speaks to an active **Step** without being asked, to steer it before it hands on its **Output**. Not designed: ADR 0007 chose asking only. A host's loop runs inside `send`, and nothing today can push a message into it part-way; it would need a new method on every host adapter, or a message attached to the next tool result.

**Blocked by:** 02

**Status:** future, needs design

## Comments

Revisit once **Operator Questions** have been used: steering may not be needed when **Steps** can ask.
