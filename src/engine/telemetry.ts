import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { BasicTracerProvider, BatchSpanProcessor } from "@opentelemetry/sdk-trace-base";
import {
  context,
  SpanKind,
  SpanStatusCode,
  trace,
  type Attributes,
  type Span,
  type Tracer,
  type TracerProvider,
} from "@opentelemetry/api";

import type { EvalResult } from "./scoring.js";

const TRACER_NAME = "telemachus";

/** GenAI semconv provider names; ours differ for Azure. */
const PROVIDER_NAMES: Record<string, string> = { "azure-openai": "azure.ai.openai" };

/**
 * OpenTelemetry GenAI spans for Runs. Parents are passed explicitly (no global context manager),
 * so concurrent Runs never cross. With no provider the OTel API's no-op tracer is used: zero effect.
 */
export class Telemetry {
  private readonly tracer: Tracer;
  constructor(provider?: TracerProvider) {
    this.tracer = (provider ?? trace.getTracerProvider()).getTracer(TRACER_NAME);
  }

  private start(name: string, kind: SpanKind, attributes: Attributes, parent?: Span): Span {
    const ctx = parent ? trace.setSpan(context.active(), parent) : context.active();
    return this.tracer.startSpan(name, { kind, attributes }, ctx);
  }

  runSpan(run: { id: string; workflowName: string; workflowId: string }): Span {
    return this.start(`invoke_workflow ${run.workflowName}`, SpanKind.INTERNAL, {
      "gen_ai.operation.name": "invoke_workflow",
      "gen_ai.agent.name": run.workflowName,
      "gen_ai.conversation.id": run.id,
      "telemachus.run.id": run.id,
      "telemachus.workflow.id": run.workflowId,
    });
  }

  stepSpan(parent: Span, step: { runId: string; id: string; attempt: number }): Span {
    return this.start(
      `invoke_agent ${step.id}`,
      SpanKind.INTERNAL,
      {
        "gen_ai.operation.name": "invoke_agent",
        "gen_ai.agent.name": step.id,
        "gen_ai.conversation.id": step.runId,
        "telemachus.run.id": step.runId,
        "telemachus.step.id": step.id,
        "telemachus.attempt": step.attempt,
      },
      parent,
    );
  }

  /** Records one Eval result as an `evaluate` span under its Step, using the GenAI evaluation attributes. */
  evaluation(parent: Span, step: { runId: string; id: string }, result: EvalResult): void {
    const span = this.start(
      `evaluate ${result.id}`,
      SpanKind.INTERNAL,
      {
        "gen_ai.evaluation.name": result.id,
        "telemachus.run.id": step.runId,
        "telemachus.step.id": step.id,
        ...(result.score !== undefined ? { "gen_ai.evaluation.score.value": result.score } : {}),
        ...(result.reason ? { "gen_ai.evaluation.explanation": result.reason } : {}),
      },
      parent,
    );
    if (result.error) fail(span, new Error(result.error));
    span.end();
  }

  chatSpan(parent: Span, model: { provider: string; name: string }): Span {
    return this.start(
      `chat ${model.name}`,
      SpanKind.CLIENT,
      {
        "gen_ai.operation.name": "chat",
        "gen_ai.provider.name": PROVIDER_NAMES[model.provider] ?? model.provider,
        "gen_ai.request.model": model.name,
      },
      parent,
    );
  }

  /** Runs `fn` inside an `execute_tool` span under `parent`. */
  async toolCall<T>(
    parent: Span,
    tool: { name: string; id?: string; type?: "function" | "extension" },
    fn: (span: Span) => Promise<T>,
  ): Promise<T> {
    const span = this.start(
      `execute_tool ${tool.name}`,
      SpanKind.INTERNAL,
      {
        "gen_ai.operation.name": "execute_tool",
        "gen_ai.tool.name": tool.name,
        "gen_ai.tool.type": tool.type ?? "extension",
        ...(tool.id ? { "gen_ai.tool.call.id": tool.id } : {}),
      },
      parent,
    );
    try {
      return await fn(span);
    } catch (e) {
      fail(span, e);
      throw e;
    } finally {
      span.end();
    }
  }
}

export function fail(span: Span, e: unknown) {
  span.setAttribute("error.type", e instanceof Error ? e.name : "Error");
  span.setStatus({ code: SpanStatusCode.ERROR, message: e instanceof Error ? e.message : String(e) });
}

/** The Turns the Step's attempt has taken so far. Not a GenAI semconv attribute, so it is ours. */
export function setTurns(span: Span, turns: number) {
  span.setAttribute("telemachus.turns", turns);
}

export function setUsage(span: Span, usage: { inputTokens: number; outputTokens: number }) {
  span.setAttribute("gen_ai.usage.input_tokens", usage.inputTokens);
  span.setAttribute("gen_ai.usage.output_tokens", usage.outputTokens);
}

/**
 * Langfuse OTLP endpoint settings from the environment (LANGFUSE_BASE_URL, LANGFUSE_PUBLIC_KEY,
 * LANGFUSE_SECRET_KEY). Undefined unless all three are set: with no backend, nothing is exported.
 */
export function langfuseExporterConfig(env: Record<string, string | undefined>) {
  const { LANGFUSE_BASE_URL: base, LANGFUSE_PUBLIC_KEY: pk, LANGFUSE_SECRET_KEY: sk } = env;
  if (!base || !pk || !sk) return undefined;
  return {
    url: `${base.replace(/\/+$/, "")}/api/public/otel/v1/traces`,
    headers: {
      Authorization: `Basic ${Buffer.from(`${pk}:${sk}`).toString("base64")}`,
      "x-langfuse-ingestion-version": "4",
    },
  };
}

/** A tracer provider exporting to Langfuse when configured; undefined otherwise. Call shutdown() on exit to flush. */
export function createTracerProvider(env: Record<string, string | undefined>): BasicTracerProvider | undefined {
  const config = langfuseExporterConfig(env);
  if (!config) return undefined;
  return new BasicTracerProvider({ spanProcessors: [new BatchSpanProcessor(new OTLPTraceExporter(config))] });
}
