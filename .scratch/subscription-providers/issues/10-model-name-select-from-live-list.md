# 10: The model name is picked from the Provider's live list

**What to build:** Choosing a **Provider** offers its models as a select instead of an empty text box. **API Providers** report models too: Anthropic and OpenAI from their own model lists using the key in the **Workspace**, Ollama from the models it has installed. These calls generate nothing and cost nothing. Azure has no key-only list (it uses deployment names), so it stays free text. The select is the main control; free text sits behind "Other…" for a model the list doesn't have yet. Switching **Provider** pre-selects the first model, or keeps the current name if the new list has it, so the user never retypes a name that belongs to another **Provider**. If a list can't be fetched or times out, the field falls back to free text with a short status line, and nothing blocks.

**Blocked by:** 09

**Status:** ready-for-agent

- [ ] Anthropic, OpenAI and Ollama report their models through the endpoint from 09; Azure reports none and stays free text.
- [ ] The model select is primary for any **Provider** with a list, with "Other…" opening free text.
- [ ] Switching **Provider** pre-selects a valid model, or keeps the current name if the new list has it.
- [ ] A failed or slow list call falls back to free text and a status line; the editor still works.
- [ ] No key reaches the browser. Tests use a fake list for each API **Provider**, including the failure case.
- [ ] README says which **Providers** list their models.
