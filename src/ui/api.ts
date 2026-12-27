import type {
  BenchmarkCaseDraft,
  BenchmarkCaseView,
  BenchmarkDraft,
  BenchmarkSettingsDoc,
  MeasurementRecord,
  BenchmarkResult,
  GuardrailLimits,
  Grader,
  MeasureRequest,
  StoredComparison,
  Calibration,
  LabelGrade,
  TrialKey,
  BenchmarkSummary,
  SharingPick,
  SharingStatus,
  Commit,
  ConnectionProvider,
  Connections,
  EngineErrorCode,
  BenchmarkCheck,
  GuideAnswer,
  GuideListening,
  GuideQuestion,
  Inventory,
  ModelProfileChanges,
  ModelProfiles,
  NewModelProfile,
  PendingApproval,
  Performance,
  ProviderInfo,
  RetrospectiveChange,
  RetrospectiveRequest,
  RunEvent,
  RunRecord,
  RunRetrospectives,
  RunWorkflow,
  SetupSource,
  SkillResource,
  ValidationResult,
  WorkflowEntry,
  WorkflowTemplate,
  WorkflowVersion,
} from "../engine/index.js";
import type { Workflow } from "../engine/workflow-schema.js";
import type { GuideLine } from "../server/app.js";

/** A request the server refused. `code` is the engine's typed error when the failure was one. */
export class ApiError extends Error {
  readonly status: number;
  readonly code?: EngineErrorCode;
  readonly problems?: string[];
  constructor(status: number, message: string, code?: EngineErrorCode, problems?: string[]) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.problems = problems;
  }
}

/**
 * The text to show for a failed call: the server's message for an ApiError, otherwise what the browser threw. A
 * TypeError is how `fetch` says the server could not be reached.
 */
export const errorMessage = (e: unknown) => {
  if (e instanceof ApiError) return e.message;
  if (e instanceof TypeError) return "Can't reach Telemachus. Check that it is still running, then try again.";
  return String(e);
};

/** What the client needs from an EventSource: the real one satisfies it, so tests can swap their own. */
export type StreamSource = Pick<EventSource, "addEventListener" | "close">;

export interface ApiDeps {
  fetch(input: string, init?: RequestInit): Promise<Response>;
  EventSource: new (url: string) => StreamSource;
}

interface Lists {
  source: StreamSource;
  open: boolean;
  followers: Set<{ event: string; hear(e: Event): void }>;
}

type ErrorBody = { error?: string; code?: EngineErrorCode; problems?: string[] };

/** The lines of a response body, each as it arrives. */
async function* lines(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    const parts = (rest + decoder.decode(value, { stream: true })).split("\n");
    rest = parts.pop()!;
    yield* parts;
  }
}

/**
 * The only place that knows the server's URLs, request bodies and error envelope. Every call resolves to the
 * engine's own types and rejects with an ApiError when the server refuses it. Streams return their unsubscribe function.
 */
export function createApi({ fetch, EventSource }: ApiDeps) {
  const enc = encodeURIComponent;

  async function respond(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
    const res = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
    if (!res.ok) {
      const e = (await res.json().catch(() => undefined)) as ErrorBody | undefined;
      throw new ApiError(res.status, e?.error ?? `Request failed (${res.status})`, e?.code, e?.problems);
    }
    return res;
  }

  const request = async <T>(method: string, path: string, body?: unknown) =>
    (await (await respond(method, path, body)).json()) as T;

  /** `onText` is called with each piece of the answer as it is written; aborting `signal` ends the model call. */
  async function askGuide(question: GuideQuestion, { onText, signal }: GuideListening = {}): Promise<GuideAnswer> {
    const res = await respond("POST", "/api/guide", question, signal);
    for await (const text of lines(res.body!)) {
      const line = JSON.parse(text) as GuideLine;
      if (line.type === "text") onText?.(line.delta);
      else if (line.type === "answer") return { reply: line.reply };
      else throw new ApiError(line.status, line.error, line.code);
    }
    throw new ApiError(res.status, "The answer was cut off before it was finished.");
  }

  const parsed = <T>(e: Event) => JSON.parse((e as MessageEvent<string>).data) as T;

  /** The one connection that carries every list of the Workspace, for as long as any is followed. */
  let lists: Lists | undefined;

  /**
   * Follows one of the Workspace's lists. A browser allows six connections to one host over all its windows, so they
   * share one. `onOpen` is called each time the connection opens, again after a drop, and for one who joins when it is
   * open already: the server does not replay what was missed, so a caller that must not go stale fetches again then.
   */
  function followList<T>(event: string, listener: (value: T) => void, onOpen?: () => void) {
    if (!lists) {
      const opened: Lists = { source: new EventSource("/api/events"), open: false, followers: new Set() };
      lists = opened;
      for (const kind of ["open", "inventory", "workflows", "runs", "retrospectives", "measurements"])
        opened.source.addEventListener(kind, (e: Event) => {
          if (kind === "open") opened.open = true;
          for (const f of [...opened.followers]) if (f.event === kind) f.hear(e);
        });
    }
    const joined = lists;
    const mine = [
      { event, hear: (e: Event) => listener(parsed<T>(e)) },
      ...(onOpen ? [{ event: "open", hear: onOpen }] : []),
    ];
    for (const f of mine) joined.followers.add(f);
    if (joined.open) onOpen?.();
    return () => {
      for (const f of mine) joined.followers.delete(f);
      if (joined.followers.size > 0 || lists !== joined) return;
      joined.source.close();
      lists = undefined;
    };
  }

  return {
    providers: {
      /** Every supported Provider's label, kind, state and models. `fresh` skips the server's 30 second cache. */
      list: (options: { fresh?: boolean } = {}) =>
        request<ProviderInfo[]>("GET", options.fresh ? "/api/providers?fresh=1" : "/api/providers"),
    },
    modelProfiles: {
      /** The Workspace's Model Profiles and whether each can be used here. `fresh` asks the Providers again. */
      list: (options: { fresh?: boolean } = {}) =>
        request<ModelProfiles>("GET", options.fresh ? "/api/model-profiles?fresh=1" : "/api/model-profiles"),
      /** Each change resolves to the new list. */
      add: (profile: NewModelProfile) => request<ModelProfiles>("POST", "/api/model-profiles", profile),
      /** A new name is written into every Step that names the Model Profile. */
      update: (name: string, changes: ModelProfileChanges) =>
        request<ModelProfiles>("PUT", `/api/model-profiles/${enc(name)}`, changes),
      /** Rejects with code `model-profile-in-use`, its `problems` listing the Steps, while any names it. */
      remove: (name: string) => request<ModelProfiles>("DELETE", `/api/model-profiles/${enc(name)}`),
    },
    connections: {
      /** This machine's Connections: every value a Provider's Connection may hold, empty when not set. */
      get: () => request<Connections>("GET", "/api/connections"),
      /** Saves some of one Provider's values; an empty one is removed. A key or token is refused. */
      save: (provider: ConnectionProvider, values: Record<string, string>) =>
        request<Connections>("PUT", `/api/connections/${enc(provider)}`, values),
    },
    guide: {
      /** One question to the Guide, with the conversation so far. */
      ask: askGuide,
    },
    workflowTemplates: {
      list: () => request<WorkflowTemplate[]>("GET", "/api/workflow-templates"),
    },
    inventory: {
      get: () => request<Inventory>("GET", "/api/inventory"),
      /** Calls `listener` with a fresh Inventory whenever Resource files change. */
      subscribe: (listener: (inventory: Inventory) => void, onOpen?: () => void) =>
        followList("inventory", listener, onOpen),
    },
    workflows: {
      list: () => request<WorkflowEntry[]>("GET", "/api/workflows"),
      /** Calls `listener` with the Workflow list whenever Workflow files change, hand edits included. */
      subscribe: (listener: (workflows: WorkflowEntry[]) => void, onOpen?: () => void) =>
        followList("workflows", listener, onOpen),
      /** `template` is the id of a Workflow Template to copy; without it the Workflow starts with one Step. */
      create: (name: string, template?: string) =>
        request<WorkflowEntry>("POST", "/api/workflows", template === undefined ? { name } : { name, template }),
      /** Invalid Workflows are saved too: the returned entry carries their problems. */
      save: (id: string, workflow: Workflow) => request<WorkflowEntry>("PUT", `/api/workflows/${enc(id)}`, workflow),
      /** A Workflow that has a Benchmark is refused (`workflow-has-benchmark`) unless `benchmark` says what becomes of it. */
      remove: async (id: string, benchmark?: "keep" | "delete") =>
        void (await request("DELETE", `/api/workflows/${enc(id)}${benchmark ? `?benchmark=${benchmark}` : ""}`)),
      /** The Workflow Versions of a Workflow, newest first. */
      versions: (id: string) => request<WorkflowVersion[]>("GET", `/api/workflows/${enc(id)}/versions`),
      /** The hash of its Setup as its files are now: what a Measurement started now would measure. */
      setup: (id: string) => request<{ hash: string }>("GET", `/api/workflows/${enc(id)}/setup`),
      /** The problems `draft` would have if it were saved as the Workflow `id`. Saves nothing. */
      validateDraft: (id: string, draft: Workflow) =>
        request<ValidationResult>("POST", `/api/workflows/${enc(id)}/validation`, draft),
      /** The problems of the Workflow's saved file. Undefined if there is no such Workflow. */
      validate: async (id: string) => {
        try {
          return await request<ValidationResult>("GET", `/api/workflows/${enc(id)}/validation`);
        } catch (e) {
          if (e instanceof ApiError && e.status === 404) return undefined;
          throw e;
        }
      },
    },
    runs: {
      /** With `reference`, the Run is a Reference Run, graded by `grader` when it ends. */
      start: (workflowId: string, inputs: Record<string, unknown>, reference?: { grader: Grader }) =>
        request<{ id: string }>("POST", "/api/runs", { workflowId, inputs, ...(reference ? { reference } : {}) }),
      /** New criteria for a Reference Run that waits; its result is graded again with them. */
      setReferenceCriteria: (id: string, grader: Grader) =>
        request<RunRecord>("PUT", `/api/runs/${enc(id)}/reference`, { grader }),
      /** Freezes a Reference Run into a Benchmark Case, with the Designer's own grade of it if given. */
      freezeReference: (id: string, label?: LabelGrade) =>
        request<BenchmarkCaseDraft>(
          "POST",
          `/api/runs/${enc(id)}/reference/freeze`,
          label === undefined ? {} : { label },
        ),
      discardReference: (id: string) => request<RunRecord>("POST", `/api/runs/${enc(id)}/reference/discard`),
      /** Run history, newest first. */
      list: () => request<RunRecord[]>("GET", "/api/runs"),
      /** Calls `listener` with the history whenever a Run starts or resumes, pauses, finishes, is cancelled or discarded. */
      subscribe: (listener: (runs: RunRecord[]) => void, onOpen?: () => void) => followList("runs", listener, onOpen),
      get: (id: string) => request<RunRecord>("GET", `/api/runs/${enc(id)}`),
      /** The Workflow the Run used, as its graph is drawn. */
      workflow: (id: string) => request<RunWorkflow>("GET", `/api/runs/${enc(id)}/workflow`),
      /** The unified diff of a finished Run's branch. Rejects with code `run-discarded` once the branch is discarded. */
      diff: async (id: string) => (await request<{ diff: string }>("GET", `/api/runs/${enc(id)}/diff`)).diff,
      /** The same of one Parallel Path the Run ended before joining, named by its first Step. */
      pathDiff: async (id: string, first: string) =>
        (await request<{ diff: string }>("GET", `/api/runs/${enc(id)}/paths/${enc(first)}/diff`)).diff,
      /** Takes a finished Run out of history, keeping its branch. */
      remove: async (id: string) => void (await request("DELETE", `/api/runs/${enc(id)}`)),
      discard: async (id: string) => void (await request("POST", `/api/runs/${enc(id)}/discard`)),
      retrospectives: {
        /** The reports, newest first, and the one being made or the last that failed or was cancelled. */
        list: (id: string) => request<RunRetrospectives>("GET", `/api/runs/${enc(id)}/retrospectives`),
        /** Calls `listener` whenever one of any Run starts, takes a Turn, ends or is deleted. */
        subscribe: (listener: (change: RetrospectiveChange) => void, onOpen?: () => void) =>
          followList("retrospectives", listener, onOpen),
        /** Goes on in the background. Rejects with code `retrospective-active` while one is being made for the Run. */
        start: (id: string, asked: RetrospectiveRequest) =>
          request<{ id: string }>("POST", `/api/runs/${enc(id)}/retrospectives`, asked),
        cancel: (id: string) => request<RunRetrospectives>("POST", `/api/runs/${enc(id)}/retrospectives/cancel`),
        remove: async (id: string, retrospective: string) =>
          void (await request("DELETE", `/api/runs/${enc(id)}/retrospectives/${enc(retrospective)}`)),
      },
      /** `step` says whose Output, here and below: it is needed when several Steps of the Run wait. */
      approve: async (id: string, step?: string) =>
        void (await request("POST", `/api/runs/${enc(id)}/approve`, { step })),
      /** Rejects the Output with a comment, which the Step receives as feedback. */
      reject: async (id: string, comment: string, step?: string) =>
        void (await request("POST", `/api/runs/${enc(id)}/reject`, { comment, step })),
      /**
       * Answers an Operator Question a running Run's Step is waiting on, with text, images (as base64) or both.
       * `questionId` says which; without it, the oldest is.
       */
      answer: async (id: string, answer: string, images: string[] = [], questionId?: string) =>
        void (await request("POST", `/api/runs/${enc(id)}/answer`, {
          answer,
          ...(images.length ? { images } : {}),
          ...(questionId === undefined ? {} : { questionId }),
        })),
      /** Where an Answer's image is served, until its Run finishes or Telemachus restarts. */
      imageUrl: (id: string, image: string) => `/api/runs/${enc(id)}/images/${enc(image)}`,
      /** Says whether the Operator is answering the Run's Operator Questions. */
      setAnswering: async (id: string, answering: boolean) =>
        void (await request("POST", `/api/runs/${enc(id)}/answering`, { answering })),
      /** Runs the Step again after a subscription limit or its last attempt stopped it. */
      resume: async (id: string, step?: string) =>
        void (await request("POST", `/api/runs/${enc(id)}/resume`, { step })),
      cancel: (id: string) => request<RunRecord>("POST", `/api/runs/${enc(id)}/cancel`),
      /** Replays the Run's events, then streams new ones. Not resumable: an error ends it. */
      events(id: string, listener: (event: RunEvent) => void) {
        const source = new EventSource(`/api/runs/${enc(id)}/events`);
        source.addEventListener("message", (e) => listener(parsed<RunEvent>(e)));
        source.addEventListener("error", () => source.close());
        return () => source.close();
      },
    },
    /** Sharing the branch `telemachus/benchmarks` with the team: the one fetch and push Telemachus makes, and its one merge outside a Run. */
    benchmarkBranch: {
      status: () => request<SharingStatus>("GET", "/api/benchmark-branch"),
      /** Fetches that branch and brings the local one up to it. Called when Benchmark mode opens. */
      fetch: () => request<SharingStatus>("POST", "/api/benchmark-branch/fetch"),
      /** Pushes that branch and nothing else. Only the Share button calls it. */
      share: () => request<SharingStatus>("POST", "/api/benchmark-branch/share"),
      resolve: (picks: Record<string, SharingPick>) =>
        request<SharingStatus>("POST", "/api/benchmark-branch/resolve", { picks }),
    },
    benchmarks: {
      list: () => request<BenchmarkSummary[]>("GET", "/api/benchmarks"),
      /**
       * Runs a committed Benchmark's Grader check, confined unless `unconfined`, and checks that the Setup given matches
       * it.
       */
      check: (id: string, setup: SetupSource, unconfined = false) =>
        request<BenchmarkCheck>("POST", `/api/benchmarks/${enc(id)}/check`, { setup, unconfined }),
      get: (id: string) => request<BenchmarkDraft>("GET", `/api/benchmarks/${enc(id)}`),
      /** Each change is one commit on the Benchmarks branch. */
      /** Names the Model Profiles that grade its Judge Grader Cases. */
      setJudges: (id: string, judges: string[]) =>
        request<BenchmarkDraft>("PUT", `/api/benchmarks/${enc(id)}/judges`, { judges }),
      /** Writes its Trial Confinement settings. */
      setSettings: (id: string, settings: BenchmarkSettingsDoc) =>
        request<BenchmarkDraft>("PUT", `/api/benchmarks/${enc(id)}/settings`, settings),
      /** How far its judges can be trusted, by its Calibration Labels. */
      calibration: (id: string) => request<Calibration>("GET", `/api/benchmarks/${enc(id)}/calibration`),
      /** One Case followed across versions: its Reference Run, and every Measurement's Trials on it. */
      caseView: (id: string, caseId: string) =>
        request<BenchmarkCaseView>("GET", `/api/benchmarks/${enc(id)}/cases/${enc(caseId)}`),
      /** Changes a Case's criteria. Measurements made before are left out of Comparisons on it. */
      setCaseCriteria: (id: string, caseId: string, grader: Grader) =>
        request<BenchmarkCaseDraft>("PUT", `/api/benchmarks/${enc(id)}/cases/${enc(caseId)}`, { grader }),
      remove: async (id: string) => void (await request("DELETE", `/api/benchmarks/${enc(id)}`)),
      removeCase: async (id: string, caseId: string) =>
        void (await request("DELETE", `/api/benchmarks/${enc(id)}/cases/${enc(caseId)}`)),
      /** The newest commits of the Workspace. */
      commits: () => request<Commit[]>("GET", "/api/commits"),
    },
    measurements: {
      /** Starts a Measurement of one Setup, which compares nothing. */
      measure: (run: MeasureRequest) => request<{ id: string }>("POST", "/api/measurements", run),
      /** The Workflow a Measurement's stored Setup holds, to be drawn. */
      setupWorkflow: (id: string) => request<WorkflowEntry>("GET", `/api/measurements/${enc(id)}/setup/workflow`),
      /** The summaries of finished Measurements of one Setup, newest first; one Workflow's when it is given. */
      results: (workflowId?: string) =>
        request<BenchmarkResult[]>(
          "GET",
          `/api/benchmark-results${workflowId === undefined ? "" : `?workflow=${enc(workflowId)}`}`,
        ),
      /** Sets two stored Measurements side by side, and keeps the Comparison. */
      compare: (comparison: { baseline: string; candidate: string; margin?: number; guardrails?: GuardrailLimits }) =>
        request<StoredComparison>("POST", "/api/benchmark-comparisons", comparison),
      comparisons: () => request<StoredComparison[]>("GET", "/api/benchmark-comparisons"),
      /** Starts no more Trials; running ones finish. */
      stop: (id: string) => request<MeasurementRecord>("POST", `/api/measurements/${enc(id)}/stop`),
      /** What the judges of one Trial were shown. */
      shown: (id: string, { case: caseId, number }: TrialKey) =>
        request<{ shown: string }>("GET", `/api/measurements/${enc(id)}/shown?case=${enc(caseId)}&number=${number}`),
      /** Writes a Calibration Label into the Benchmark, for the Designer to commit. */
      label: (id: string, { case: caseId, number }: TrialKey, label: LabelGrade) =>
        request<Calibration>("POST", `/api/measurements/${enc(id)}/labels`, { case: caseId, number, label }),
      /** Deletes a finished Measurement, and the Comparisons that use it. */
      remove: (id: string) => request<{ comparisons: string[] }>("DELETE", `/api/measurements/${enc(id)}`),
      /** Deletes every Measurement of a Workflow, and the Comparisons that use them. */
      removeAll: (workflowId: string) =>
        request<{ measurements: string[]; comparisons: string[] }>(
          "DELETE",
          `/api/measurements?workflow=${enc(workflowId)}`,
        ),
      /** Measurement history, newest first. */
      list: () => request<MeasurementRecord[]>("GET", "/api/measurements"),
      /** Calls `listener` with the history whenever a Measurement changes. */
      subscribe: (listener: (runs: MeasurementRecord[]) => void, onOpen?: () => void) =>
        followList("measurements", listener, onOpen),
    },
    approvals: {
      list: () => request<PendingApproval[]>("GET", "/api/approvals"),
    },
    performance: {
      get: () => request<Performance>("GET", "/api/performance"),
    },
    skills: {
      /** Rewrites a skill's name, description and body in place. Nothing is committed. */
      save: (path: string, fields: { name: string; description: string; body: string }) =>
        request<SkillResource>("PUT", "/api/skills", { path, ...fields }),
      /** Other files in a skill's folder, read-only. */
      files: (path: string) => request<string[]>("GET", `/api/skills/files?path=${enc(path)}`),
      /** Creates a new skill and returns it, ready to open for editing. */
      create: (fields: { name: string; description: string; location?: string }) =>
        request<SkillResource>("POST", "/api/skills", fields),
    },
  };
}

export type Api = ReturnType<typeof createApi>;

/** The client for the browser. The wrapper keeps `fetch` from being called with the wrong `this`. */
export const api = createApi({
  fetch: (input, init) => globalThis.fetch(input, init),
  EventSource: globalThis.EventSource,
});
