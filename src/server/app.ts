import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { stream, streamSSE } from "hono/streaming";
import {
  EngineError,
  BenchmarkSettingsDoc,
  type MeasurementRecord,
  type Engine,
  type EngineErrorCode,
  type LabelGrade,
  type SharingPick,
  type TrialKey,
  findTrial,
  type RunEvent,
} from "../engine/index.js";
import { MAX_IMAGES, MAX_IMAGE_MB } from "../engine/answer-image-rules.js";
import { mayEndStream, streamIsOver } from "../engine/run-state.js";
import { storedWorkflow } from "../engine/setup.js";

/** HTTP status of every typed engine error. Adding an error code without a status is a compile error. */
const STATUS: Record<EngineErrorCode, 400 | 404 | 409 | 429 | 502> = {
  "invalid-connection": 400,
  "benchmark-measuring": 409,
  "workflow-has-benchmark": 409,
  "invalid-question": 400,
  "invalid-retrospective": 400,
  "retrospective-active": 409,
  "retrospective-not-active": 409,
  "unknown-retrospective": 404,
  "provider-unusable": 400,
  "limit-reached": 429,
  "model-failed": 502,
  "unknown-workflow": 404,
  "unknown-commit": 404,
  "unknown-workflow-template": 404,
  "unknown-run": 404,
  "invalid-workflow": 400,
  "invalid-inputs": 400,
  "unknown-model-profile": 404,
  "invalid-model-profile": 400,
  "model-profile-exists": 409,
  "model-profile-in-use": 409,
  "model-profiles-unreadable": 409,
  "workflow-unreadable": 409,
  "model-profile-unusable": 400,
  "missing-shell": 400,
  "git-too-old": 400,
  "workflow-changed": 409,
  "unknown-parallel-path": 404,
  "confinement-unavailable": 409,
  "comment-required": 400,
  "step-required": 400,
  "answer-required": 400,
  "invalid-image": 400,
  "answering-required": 400,
  "unknown-mcp-server": 400,
  "mcp-server-conflict": 400,
  "mcp-needs-setup": 400,
  "missing-secret": 400,
  "unknown-mcp-tool": 400,
  "mcp-start-failed": 400,
  "run-active": 409,
  "run-discarded": 409,
  "run-is-trial": 409,
  "unknown-benchmark": 404,
  "invalid-benchmark": 400,
  "uncommitted-benchmark": 409,
  "uncommitted-workflow": 409,
  "unknown-benchmark-case": 404,
  "invalid-reference-run": 400,
  "not-a-reference-run": 409,
  "unknown-workflow-version": 400,
  "unknown-measurement": 404,
  "invalid-measurement": 400,
  "incompatible-measurement": 409,
  "unenforceable-budget": 400,
  "measurement-not-active": 409,
  "measurement-not-finished": 409,
  "unknown-benchmark-result": 404,
  "invalid-comparison": 400,
  "uncalibrated-judge": 409,
  "simulated-operator-required": 409,
  "invalid-calibration-label": 400,
  "grader-check-failed": 409,
  "not-awaiting-approval": 409,
  "not-awaiting-answer": 409,
  "not-resumable": 409,
  "run-not-active": 409,
  "unknown-skill": 404,
  "skill-not-editable": 400,
  "invalid-skill-name": 400,
  "invalid-skill-location": 400,
  "skill-exists": 409,
  "benchmarks-not-shareable": 409,
  "benchmark-conflicts": 409,
  "benchmark-share-failed": 502,
};

/** Room for as many images as an Answer may hold, each a third larger as base64, and its text. */
const MAX_ANSWER_BYTES = Math.ceil(MAX_IMAGES * MAX_IMAGE_MB * 1.4 + 1) * 1024 * 1024;

/** One line of the Guide's streamed answer, as JSON: pieces of its text, then the whole answer or why there is none. */
export type GuideLine =
  | { type: "text"; delta: string }
  | { type: "answer"; reply: string }
  | { type: "failed"; status: number; code?: EngineErrorCode; error: string };

/**
 * A Measurement as it is sent: without what each Trial's judges were shown, which is large, sent again with every
 * change, and asked for one Trial at a time when it is labelled.
 */
const withoutJudgeShown = (run: MeasurementRecord): MeasurementRecord => ({
  ...run,
  // Left out of the JSON for being undefined.
  trials: run.trials.map((trial) => ({ ...trial, judgeShown: undefined })),
});

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** The name in a Host header, without its port: `localhost:4300` → `localhost`, `[::1]:4300` → `[::1]`. */
const hostnameOf = (host: string) => host.replace(/:\d+$/, "").toLowerCase();

/** Whether an Origin is this server itself: the same host and port as the request's Host, or loopback when it has none. */
const sameServer = (origin: string, host: string | undefined) => {
  try {
    const { host: originHost } = new URL(origin);
    return host === undefined ? LOOPBACK.has(hostnameOf(originHost)) : originHost === host.toLowerCase();
  } catch {
    return false;
  }
};

/** Thin HTTP adapter over the engine: parses requests, maps typed errors to statuses, streams events. */
export function createApp(engine: Engine): Hono {
  const app = new Hono();

  // Only this machine's own page may drive Telemachus: a Run executes shell tools in the Workspace. A Host that isn't
  // loopback is DNS rebinding; a change whose Origin isn't this server is another site's page (browsers always send
  // Origin on a cross-site POST, even as text/plain). Clients that send no Origin, such as curl, are not a browser.
  app.use("*", async (c, next) => {
    const host = c.req.header("host");
    if (host !== undefined && !LOOPBACK.has(hostnameOf(host))) return c.text("Forbidden", 403);
    const origin = c.req.header("origin");
    if (!SAFE_METHODS.has(c.req.method) && origin !== undefined && !sameServer(origin, host))
      return c.text("Forbidden", 403);
    await next();
  });

  /** Runs `action`; an EngineError becomes `{ code, error, problems }` with the status from the table, anything else is rethrown. */
  const guarded = async (c: Context, action: () => Promise<Response>) => {
    try {
      return await action();
    } catch (e) {
      if (!(e instanceof EngineError)) throw e;
      return c.json({ code: e.code, error: e.message, problems: e.problems }, STATUS[e.code]);
    }
  };

  /** Server-sent events, for as long as the client stays connected. `follow` is given what sends one of a kind. */
  const sse = (c: Context, follow: (send: (event: string) => (value: unknown) => void) => (() => void)[]) =>
    streamSSE(c, async (stream) => {
      const stops = follow((event) => (value) => void stream.writeSSE({ event, data: JSON.stringify(value) }));
      await new Promise<void>((resolve) => stream.onAbort(resolve));
      for (const stop of stops) stop();
    });

  // Every list of the Workspace that changes, each carried whole by an event of its own: `inventory` when a Resource
  // file changes, `workflows` when a Workflow file does, hand edits included, `runs` when a Run starts, pauses,
  // finishes, is cancelled or discarded, and `measurements` when a Measurement changes. `retrospectives` only names the
  // Run whose Retrospectives changed, with how far the one being made is: its reports are fetched. One connection for
  // all: a browser allows six to one host over all its windows, and one for each list left a second window none.
  app.get("/api/events", (c) =>
    sse(c, (send) => {
      const measurements = send("measurements");
      return [
        engine.onInventoryChange(send("inventory")),
        engine.onWorkflowsChange(send("workflows")),
        engine.onRunsChange(send("runs")),
        engine.onRetrospectives(send("retrospectives")),
        engine.onMeasurements((runs) => measurements(runs.map(withoutJudgeShown))),
      ];
    }),
  );
  app.get("/api/inventory", async (c) => c.json(await engine.inventory()));
  // Every supported Provider's label, kind, state and models, for the Provider and model pickers.
  // `?fresh=1` skips the cache, for the Refresh button.
  app.get("/api/providers", async (c) => c.json(await engine.providers({ fresh: c.req.query("fresh") === "1" })));
  // The Workspace's Model Profiles and whether each can be used here. Every change answers with the new list.
  app.get("/api/model-profiles", async (c) =>
    c.json(await engine.modelProfiles({ fresh: c.req.query("fresh") === "1" })),
  );
  /** The fields of a Model Profile a request body gives, each as the type it should be. */
  const profileFields = async (c: Context) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    return {
      ...(typeof body.name === "string" ? { name: body.name } : {}),
      ...(typeof body.provider === "string" ? { provider: body.provider } : {}),
      ...(typeof body.model === "string" ? { model: body.model } : {}),
      ...(typeof body.default === "boolean" ? { default: body.default } : {}),
    };
  };
  app.post("/api/model-profiles", (c) =>
    guarded(c, async () => {
      const profile = { name: "", provider: "", model: "", ...(await profileFields(c)) };
      return c.json(await engine.addModelProfile(profile), 201);
    }),
  );
  app.put("/api/model-profiles/:name", (c) =>
    guarded(c, async () => c.json(await engine.updateModelProfile(c.req.param("name")!, await profileFields(c)))),
  );
  app.delete("/api/model-profiles/:name", (c) =>
    guarded(c, async () => c.json(await engine.deleteModelProfile(c.req.param("name")!))),
  );
  // This machine's Connections: every value a Provider's Connection may hold, none of them secret.
  app.get("/api/connections", (c) => c.json(engine.connections()));
  // Saves some of one Provider's values; an empty one is removed. A key or token is refused.
  app.put("/api/connections/:provider", (c) =>
    guarded(c, async () =>
      c.json(engine.saveConnection(c.req.param("provider"), await c.req.json().catch(() => undefined))),
    ),
  );
  // One question to the Guide, with the conversation so far. The server keeps none of it. The answer is streamed as it
  // is written, and hanging up ends the model call: that is how the browser stops one.
  app.post("/api/guide", async (c) => {
    const question = await c.req.json().catch(() => ({}));
    const { signal } = c.req.raw;
    c.header("Content-Type", "application/x-ndjson");
    return stream(c, async (out) => {
      const write = (line: GuideLine) => out.write(`${JSON.stringify(line)}\n`);
      try {
        const onText = (delta: string) => void write({ type: "text", delta });
        await write({ type: "answer", ...(await engine.askGuide(question, { onText, signal })) });
      } catch (e) {
        // Nobody is left to tell.
        if (signal.aborted) return;
        if (e instanceof EngineError)
          await write({ type: "failed", status: STATUS[e.code], code: e.code, error: e.message });
        else {
          console.error(e);
          await write({ type: "failed", status: 500, error: "Request failed (500)" });
        }
      }
    });
  });
  app.get("/api/workflow-templates", async (c) => c.json(await engine.listWorkflowTemplates()));
  app.get("/api/workflows", async (c) => c.json(await engine.workflows()));
  app.post("/api/workflows", (c) =>
    guarded(c, async () => {
      const body = (await c.req.json().catch(() => ({}))) as { name?: string; template?: string };
      const template = typeof body.template === "string" ? body.template : undefined;
      const options = template === undefined ? undefined : { template };
      return c.json(await engine.createWorkflow(String(body.name ?? ""), options), 201);
    }),
  );
  // The commits a Workflow can be compared at, newest first.
  app.get("/api/workflows/:id/versions", (c) =>
    guarded(c, async () => c.json(await engine.workflowVersions(c.req.param("id")))),
  );
  // What a Measurement started now would measure, to tell whether one already measured it.
  app.get("/api/workflows/:id/setup", (c) =>
    guarded(c, async () => c.json(await engine.workflowSetup(c.req.param("id")))),
  );
  app.put("/api/workflows/:id", (c) =>
    guarded(c, async () => c.json(await engine.saveWorkflow(c.req.param("id"), await c.req.json().catch(() => ({}))))),
  );
  // A Workflow that has a Benchmark is deleted only with `?benchmark=keep` or `?benchmark=delete`: the Designer chooses.
  app.delete("/api/workflows/:id", (c) =>
    guarded(c, async () => {
      const choice = c.req.query("benchmark");
      if (choice !== undefined && choice !== "keep" && choice !== "delete")
        return c.json({ error: "`benchmark` is `keep` or `delete`" }, 400);
      await engine.deleteWorkflow(c.req.param("id"), choice === undefined ? {} : { benchmark: choice });
      return c.json({ ok: true });
    }),
  );
  app.put("/api/skills", (c) =>
    guarded(c, async () => {
      const body = (await c.req.json().catch(() => ({}))) as {
        path?: unknown;
        name?: unknown;
        description?: unknown;
        body?: unknown;
      };
      return c.json(
        await engine.saveSkill(String(body.path ?? ""), {
          name: String(body.name ?? ""),
          description: String(body.description ?? ""),
          body: String(body.body ?? ""),
        }),
      );
    }),
  );
  app.get("/api/skills/files", async (c) => c.json(await engine.skillFiles(c.req.query("path") ?? "")));
  app.post("/api/skills", (c) =>
    guarded(c, async () => {
      const body = (await c.req.json().catch(() => ({}))) as {
        name?: unknown;
        description?: unknown;
        location?: unknown;
      };
      return c.json(
        await engine.createSkill({
          name: String(body.name ?? ""),
          description: String(body.description ?? ""),
          ...(typeof body.location === "string" ? { location: body.location } : {}),
        }),
        201,
      );
    }),
  );
  app.get("/api/workflows/:id/validation", async (c) => {
    const result = await engine.validateWorkflow(c.req.param("id"));
    return result ? c.json(result) : c.json({ error: "No such Workflow" }, 404);
  });
  // The problems of a draft, as if it were saved as this Workflow. Saves nothing.
  app.post("/api/workflows/:id/validation", async (c) =>
    c.json(await engine.validateDraft(c.req.param("id"), await c.req.json().catch(() => ({})))),
  );

  app.post("/api/runs", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      workflowId?: string;
      inputs?: Record<string, unknown>;
      answering?: unknown;
      reference?: { grader?: unknown };
    };
    return guarded(c, async () => {
      const run = await engine.startRun(String(body.workflowId ?? ""), body.inputs ?? {}, {
        ...(typeof body.answering === "boolean" ? { answering: body.answering } : {}),
        // A Reference Run: the criteria its Grader applies when it ends. The engine checks them.
        ...(body.reference && typeof body.reference === "object"
          ? { reference: { grader: body.reference.grader } }
          : {}),
      });
      return c.json({ id: run.id }, 202);
    });
  });
  app.get("/api/runs", async (c) => c.json(await engine.listRuns()));
  // Reference Runs that have ended and wait for the Designer to freeze or discard them.
  app.get("/api/reference-runs", async (c) => c.json(await engine.referenceRuns()));
  app.get("/api/runs/:id", async (c) => {
    const run = await engine.getRun(c.req.param("id"));
    return run ? c.json(run) : c.json({ error: "No such Run" }, 404);
  });
  app.delete("/api/runs/:id", (c) =>
    guarded(c, async () => {
      await engine.deleteRun(c.req.param("id"));
      return c.json({ ok: true });
    }),
  );
  app.get("/api/runs/:id/workflow", async (c) => {
    const found = await engine.runWorkflow(c.req.param("id"));
    return found ? c.json(found) : c.json({ error: "No such Run" }, 404);
  });
  app.get("/api/runs/:id/diff", (c) =>
    guarded(c, async () => c.json({ diff: await engine.runDiff(c.req.param("id")) })),
  );
  // What one Parallel Path changed, named by its first Step, when its work is not on the Run's branch.
  app.get("/api/runs/:id/paths/:first/diff", (c) =>
    guarded(c, async () => c.json({ diff: await engine.runPathDiff(c.req.param("id"), c.req.param("first")) })),
  );
  // A finished Run's Retrospectives: the reports, and the one being made or the last that came to nothing.
  app.get("/api/runs/:id/retrospectives", (c) =>
    guarded(c, async () => c.json(await engine.retrospectives(c.req.param("id")))),
  );
  // `{ model, question }`: starts one in the background, through that Model Profile.
  app.post("/api/runs/:id/retrospectives", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    return guarded(c, async () => c.json({ id: (await engine.startRetrospective(c.req.param("id"), body)).id }, 202));
  });
  app.post("/api/runs/:id/retrospectives/cancel", (c) =>
    guarded(c, async () => c.json(await engine.cancelRetrospective(c.req.param("id")))),
  );
  app.delete("/api/runs/:id/retrospectives/:retrospective", (c) =>
    guarded(c, async () => {
      await engine.deleteRetrospective(c.req.param("id"), c.req.param("retrospective"));
      return c.json({ ok: true });
    }),
  );
  // A Reference Run: new criteria, `{ grader }`, which grade it again; frozen as a Benchmark Case, with the Designer's
  // grade `{ label }` if given; or let go.
  app.put("/api/runs/:id/reference", async (c) => {
    const { grader } = (await c.req.json().catch(() => ({}))) as { grader?: unknown };
    return guarded(c, async () => c.json(await engine.setReferenceCriteria(c.req.param("id"), grader)));
  });
  app.post("/api/runs/:id/reference/freeze", async (c) => {
    const { label } = (await c.req.json().catch(() => ({}))) as { label?: LabelGrade };
    return guarded(c, async () =>
      c.json(await engine.freezeReferenceRun(c.req.param("id"), label === undefined ? {} : { label }), 201),
    );
  });
  app.post("/api/runs/:id/reference/discard", (c) =>
    guarded(c, async () => c.json(await engine.discardReferenceRun(c.req.param("id")))),
  );
  app.post("/api/runs/:id/discard", (c) =>
    guarded(c, async () => {
      await engine.discardRun(c.req.param("id"));
      return c.json({ ok: true });
    }),
  );
  // Sharing the branch `telemachus/benchmarks`: the one fetch and push Telemachus makes, and its one merge outside a Run (ADR 0019).
  app.get("/api/benchmark-branch", (c) => guarded(c, async () => c.json(await engine.benchmarkSharing())));
  app.post("/api/benchmark-branch/fetch", (c) => guarded(c, async () => c.json(await engine.fetchBenchmarks())));
  app.post("/api/benchmark-branch/share", (c) => guarded(c, async () => c.json(await engine.shareBenchmarks())));
  app.post("/api/benchmark-branch/resolve", async (c) => {
    const { picks } =
      (await (c.req.json().catch(() => null) as Promise<{ picks?: Record<string, SharingPick> } | null>)) ?? {};
    return guarded(c, async () => c.json(await engine.resolveBenchmarkConflicts(picks ?? {})));
  });
  // The Workflows that have a Benchmark, kept on the branch `telemachus/benchmarks`. A Benchmark's id is its Workflow's.
  app.get("/api/benchmarks", async (c) => c.json(await engine.benchmarks()));
  // Writing Benchmarks: the engine checks what is given and makes one commit on the branch for each change.
  const given = async (c: Context) => ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  app.get("/api/benchmarks/:id", (c) => guarded(c, async () => c.json(await engine.benchmark(c.req.param("id")))));
  app.get("/api/benchmarks/:id/calibration", (c) =>
    guarded(c, async () => c.json(await engine.calibration(c.req.param("id")))),
  );
  app.put("/api/benchmarks/:id/judges", async (c) => {
    const { judges } = await given(c);
    // The engine refuses anything but a list of Model Profile names.
    return guarded(c, async () => c.json(await engine.setBenchmarkJudges(c.req.param("id")!, judges as string[])));
  });
  app.put("/api/benchmarks/:id/settings", async (c) => {
    // The engine refuses a value of the wrong kind or out of range.
    const settings = (await given(c)) as BenchmarkSettingsDoc;
    return guarded(c, async () => c.json(await engine.setBenchmarkSettings(c.req.param("id")!, settings)));
  });
  // One Case followed across versions: its Reference Run beside every Measurement's Trials on it.
  app.get("/api/benchmarks/:id/cases/:case", (c) =>
    guarded(c, async () => c.json(await engine.benchmarkCase(c.req.param("id"), c.req.param("case")))),
  );
  // The criteria of a frozen Benchmark Case: `{ grader }`. Nothing else of a Case is changed by hand.
  app.put("/api/benchmarks/:id/cases/:case", async (c) => {
    const { grader } = await given(c);
    return guarded(c, async () =>
      c.json(await engine.setBenchmarkCaseCriteria(c.req.param("id")!, c.req.param("case")!, grader)),
    );
  });
  app.delete("/api/benchmarks/:id", (c) =>
    guarded(c, async () => {
      await engine.deleteBenchmark(c.req.param("id"));
      return c.json({ ok: true });
    }),
  );
  app.delete("/api/benchmarks/:id/cases/:case", (c) =>
    guarded(c, async () => {
      await engine.deleteBenchmarkCase(c.req.param("id"), c.req.param("case"));
      return c.json({ ok: true });
    }),
  );
  // The newest commits of the Workspace, for picking the one a Setup is read from.
  app.get("/api/commits", async (c) => c.json(await engine.recentCommits()));
  const setupSource = (value: unknown) => {
    const { workflowId, commit } = (value ?? {}) as Record<string, unknown>;
    return { workflowId: String(workflowId ?? ""), ...(typeof commit === "string" && commit ? { commit } : {}) };
  };
  // Runs the Grader check, and for the Setup given that it matches the Benchmark. It spends nothing.
  app.post("/api/benchmarks/:id/check", async (c) => {
    const { setup, unconfined } = await given(c);
    return guarded(c, async () =>
      c.json(
        await engine.checkGraders(c.req.param("id")!, {
          ...(setup === undefined ? {} : { setup: setupSource(setup) }),
          unconfined: unconfined === true,
        }),
      ),
    );
  });
  app.post("/api/measurements", async (c) => {
    const body = await given(c);
    return guarded(c, async () => {
      // A Measurement measures one Setup: it compares nothing.
      const run = await engine.measureBenchmark({
        workflowId: String(body.workflowId ?? ""),
        ...(typeof body.commit === "string" && body.commit ? { commit: body.commit } : {}),
        ...(body.k === undefined ? {} : { k: body.k as number }),
        ...(body.concurrency === undefined ? {} : { concurrency: body.concurrency as number }),
        ...(body.budget === undefined ? {} : { budget: body.budget as number }),
        keepTrialRepositories: body.keepTrialRepositories === true,
        unconfined: body.unconfined === true,
        collectLabels: body.collectLabels === true,
        allowUnverifiedJudge: body.allowUnverifiedJudge !== false,
      });
      return c.json({ id: run.id }, 202);
    });
  });
  app.get("/api/measurements", async (c) => c.json((await engine.listMeasurements()).map(withoutJudgeShown)));
  // Deletes every Measurement of the Workflow named by `?workflow=`, and the Comparisons that use them; the ids are answered.
  app.delete("/api/measurements", (c) =>
    guarded(c, async () => {
      const workflow = c.req.query("workflow");
      if (!workflow) return c.json({ error: "Name the Workflow to delete the Measurements of: `?workflow=`" }, 400);
      return c.json(await engine.deleteMeasurements(workflow));
    }),
  );
  app.get("/api/measurements/:id", async (c) => {
    const run = await engine.getMeasurement(c.req.param("id"));
    return run ? c.json(run) : c.json({ error: "No such Measurement" }, 404);
  });
  // Deletes a finished Measurement and the Comparisons that use it; the ids of those are answered.
  app.delete("/api/measurements/:id", (c) =>
    guarded(c, async () => c.json(await engine.deleteMeasurement(c.req.param("id")))),
  );
  // The Setup it measured, as it was kept when the Measurement started.
  app.get("/api/measurements/:id/setup", async (c) => {
    const setup = await engine.measurementSetup(c.req.param("id"));
    return setup ? c.json(setup) : c.json({ error: "No Setup was kept for this Measurement" }, 404);
  });
  // The Workflow a stored Setup holds, parsed, so it can be drawn.
  app.get("/api/measurements/:id/setup/workflow", async (c) => {
    const stored = await engine.measurementSetup(c.req.param("id"));
    const entry = stored ? storedWorkflow(stored) : undefined;
    return entry ? c.json(entry) : c.json({ error: "No Setup was kept for this Measurement" }, 404);
  });
  // The summaries of finished Measurements of one Setup, newest first; `?workflow=` limits them to one Workflow.
  app.get("/api/benchmark-results", async (c) => c.json(await engine.benchmarkResults(c.req.query("workflow"))));
  app.get("/api/benchmark-results/:id", async (c) => {
    const result = await engine.benchmarkResult(c.req.param("id"));
    return result ? c.json(result) : c.json({ error: "No such stored Measurement" }, 404);
  });
  // A Comparison of two stored Measurements, made now with the Margin and Guardrails given, and kept.
  app.post("/api/benchmark-comparisons", async (c) => {
    const body = await given(c);
    return guarded(c, async () =>
      c.json(
        await engine.compareMeasurements({
          baseline: String(body.baseline ?? ""),
          candidate: String(body.candidate ?? ""),
          ...(body.margin === undefined ? {} : { margin: body.margin as number }),
          ...(body.guardrails === undefined ? {} : { guardrails: body.guardrails as object }),
        }),
        201,
      ),
    );
  });
  app.get("/api/benchmark-comparisons", async (c) => c.json(await engine.benchmarkComparisons()));
  app.get("/api/benchmark-comparisons/:id", async (c) => {
    const comparison = await engine.benchmarkComparison(c.req.param("id"));
    return comparison ? c.json(comparison) : c.json({ error: "No such Comparison" }, 404);
  });
  // No more Trials start; running ones finish, and the verdict covers the completed ones.
  app.post("/api/measurements/:id/stop", (c) =>
    guarded(c, async () => c.json(withoutJudgeShown(await engine.stopMeasurement(c.req.param("id"))))),
  );
  // What the judges of one Trial were shown, for the Designer to label it by.
  app.get("/api/measurements/:id/shown", async (c) => {
    const run = await engine.getMeasurement(c.req.param("id"));
    const { case: caseId, number } = c.req.query();
    // The engine's lookup: a number it doesn't know matches no Trial.
    const trial = run && findTrial(run, { case: caseId, number: Number(number) } as TrialKey);
    return trial?.judgeShown === undefined
      ? c.json({ error: "No judge was shown a result of this Trial" }, 404)
      : c.json({ shown: trial.judgeShown });
  });
  // A Calibration Label, written into the Benchmark. Nothing is committed.
  app.post("/api/measurements/:id/labels", async (c) => {
    const { case: caseId, number, label } = await given(c);
    // The engine refuses a Trial that is not there, and a label of the wrong kind.
    const trial = { case: caseId, number } as TrialKey;
    return guarded(c, async () => c.json(await engine.labelTrial(c.req.param("id")!, trial, label as LabelGrade), 201));
  });
  app.get("/api/performance", async (c) => c.json(await engine.performance()));
  app.get("/api/approvals", async (c) => c.json(await engine.pendingApprovals()));
  // Deciding a pause: `{ step }` says which, and is needed only when the Run waits at several Steps.
  const stepOf = async (c: Context) => {
    const body = (await c.req.json().catch(() => ({}))) as { step?: unknown } | null;
    return typeof body?.step === "string" ? body.step : undefined;
  };
  app.post("/api/runs/:id/approve", (c) =>
    guarded(c, async () => c.json({ id: (await engine.approveRun(c.req.param("id"), await stepOf(c))).id }, 202)),
  );
  app.post("/api/runs/:id/reject", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { comment?: unknown };
    const comment = typeof body.comment === "string" ? body.comment : "";
    return guarded(c, async () => {
      const { id } = await engine.rejectRun(c.req.param("id"), comment, await stepOf(c));
      return c.json({ id }, 202);
    });
  });
  // `{ answer, images, questionId }`: text, images (each its file as base64), or both, to that question or else the
  // oldest. It is held in memory whole, so it is bounded.
  const answerLimit = bodyLimit({
    maxSize: MAX_ANSWER_BYTES,
    onError: (c) => c.json({ code: "invalid-image", error: "These images are too large to send." }, 413),
  });
  app.post("/api/runs/:id/answer", answerLimit, async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      answer?: unknown;
      images?: unknown;
      questionId?: unknown;
    };
    const answer = typeof body.answer === "string" ? body.answer : "";
    const images = Array.isArray(body.images) ? body.images.map(String) : [];
    return guarded(c, async () => {
      const question = typeof body.questionId === "string" ? body.questionId : undefined;
      await engine.answerRun(c.req.param("id"), answer, images, question);
      return c.json({ ok: true }, 202);
    });
  });
  // An image of an Answer, while its Run is unfinished. It is never written to disk, so the browser must not keep it.
  app.get("/api/runs/:id/images/:image", (c) => {
    const image = engine.answerImage(c.req.param("id"), c.req.param("image"));
    if (!image) return c.json({ error: "This image is no longer available" }, 404);
    return c.body(Buffer.from(image.data, "base64"), 200, {
      "Content-Type": image.type,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin",
    });
  });
  app.post("/api/runs/:id/answering", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { answering?: unknown };
    return guarded(c, async () => {
      await engine.setRunAnswering(c.req.param("id"), body.answering as boolean);
      return c.json({ ok: true });
    });
  });
  app.post("/api/runs/:id/resume", (c) =>
    guarded(c, async () => c.json({ id: (await engine.resumeRun(c.req.param("id"), await stepOf(c))).id }, 202)),
  );
  app.post("/api/runs/:id/cancel", (c) => guarded(c, async () => c.json(await engine.cancelRun(c.req.param("id")))));
  app.get("/api/runs/:id/events", async (c) => {
    const id = c.req.param("id");
    if (!(await engine.getRun(id))) return c.json({ error: "No such Run" }, 404);
    return streamSSE(c, async (stream) => {
      let finish!: () => void;
      const finished = new Promise<void>((resolve) => (finish = resolve));
      let chain = Promise.resolve();
      // The replay of past events must not end the stream: a Run that paused earlier may be running again.
      let replaying = true;
      const unsubscribe = await engine.subscribe(id, (event: RunEvent) => {
        chain = chain.then(() => stream.writeSSE({ data: JSON.stringify(event) }));
        if (!replaying && mayEndStream(event)) chain.then(finish);
      });
      replaying = false;
      // Over once paused or finished: the Run's status is the fold of its events, so it changes only with them.
      const current = await engine.getRun(id);
      if (!current || streamIsOver(current)) chain.then(finish);
      stream.onAbort(finish);
      await finished;
      unsubscribe();
      await chain;
    });
  });
  return app;
}
