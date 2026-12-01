# Telemetry uses OpenTelemetry, with Langfuse as the default backend, instead of LangSmith

LangSmith is the natural partner for LangGraph, but it is a hosted product, which conflicts with the no-lock-in stance of ADR 0002. Runs emit OpenTelemetry GenAI spans and eval scores, so the backend can be swapped. Langfuse is the default because it can be self-hosted.
