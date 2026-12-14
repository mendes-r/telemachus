# 03: Making portable Cases

**What to build:** Designers make and edit Cases with Starting Files in Benchmark mode, and turn a real Run into a portable Case. See [spec](../spec.md), stories 9–11.

**Blocked by:** 02

**Status:** ready-for-agent

- [ ] The Case form chooses the start: a commit, or Starting Files; Starting Files can be listed, added (from a file or pasted), replaced and removed; the reference becomes a patch for Starting Files.
- [ ] "Make a Benchmark Case from this Run, with Starting Files" copies the Run's base commit's tracked files into the Case, after a warning that states their number and total size.
- [ ] Changes are written as plain files for the Designer to commit; Telemachus never commits.
- [ ] Engine and server tests: making a Case with Starting Files from a Run, the size figures, and the round trip of the Case format with Starting Files. A UI unit test of the form's start choice.
