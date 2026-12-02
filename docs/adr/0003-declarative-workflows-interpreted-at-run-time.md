# Workflows are declarative YAML interpreted into LangGraph at run time

LangGraph graphs are normally written as code, which a visual editor cannot safely round-trip. Workflows are therefore declarative YAML files in `.telemachus/workflows/`, the single source of truth that the UI edits, and an interpreter builds the `StateGraph` from them on each Run. No graph code is generated. Custom logic is supplied as named plugin functions that the YAML references, and is never inlined into the graph.
