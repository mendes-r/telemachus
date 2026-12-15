import type {
  BenchmarkRunRecord,
  Inventory,
  ModelProfiles,
  PendingApproval,
  Performance,
  RunRecord,
  WorkflowEntry,
  WorkflowTemplate,
} from "../engine/index.js";
import { pendingApprovals } from "../engine/run-state.js";
import type { Api } from "./api.js";

/** One piece of server data that many components read and that stays fresh while any of them is on screen. */
export interface Store<T> {
  /** The latest value. Undefined until the first one arrives. */
  get(): T | undefined;
  /** For `useSyncExternalStore`. The source is followed while at least one listener is subscribed. */
  subscribe(listener: () => void): () => void;
  /** Sets the value for a change this client made itself, so it shows at once. The next push overwrites it. */
  update(change: (current: T | undefined) => T): void;
}

interface Source<T> {
  /** Fetches the value. Without it the value only ever arrives by `push`. */
  load?: () => Promise<T>;
  /** Starts following the source. `push` sets a new value, `reload` fetches it again. Returns a stop function. */
  connect(push: (value: T) => void, reload: () => void): () => void;
}

function createStore<T>(source: Source<T>): Store<T> {
  let value: T | undefined;
  /** Counts every change of the value, so a fetch that was overtaken by a push can be dropped. */
  let version = 0;
  let disconnect: (() => void) | undefined;
  const listeners = new Set<() => void>();

  const set = (next: T) => {
    value = next;
    version++;
    for (const l of [...listeners]) l();
  };
  const reload = () => {
    if (!source.load) return;
    const at = version;
    source
      .load()
      .then((loaded) => {
        if (version === at) set(loaded);
      })
      // A failed fetch keeps what is shown. The next push, reconnect or subscriber tries again.
      .catch(() => {});
  };

  return {
    get: () => value,
    update: (change) => set(change(value)),
    subscribe(listener) {
      listeners.add(listener);
      if (!disconnect) {
        disconnect = source.connect(set, reload);
        reload();
      }
      return () => {
        listeners.delete(listener);
        // Not at once: switching screens unsubscribes one component and subscribes the next in the same commit.
        queueMicrotask(() => {
          if (listeners.size > 0) return;
          disconnect?.();
          disconnect = undefined;
        });
      };
    },
  };
}

/**
 * The server's data as stores. Each is fetched once and then kept fresh by the server's stream, however many components
 * read it, and fetched again whenever its stream reconnects, because the server does not replay what was missed.
 */
export function createLiveData(api: Api) {
  /** A source that follows a server stream, and fetches again when it reconnects (not when it first opens). */
  const stream =
    <T>(subscribe: (listener: (value: T) => void, onOpen: () => void) => () => void) =>
    (push: (value: T) => void, reload: () => void) => {
      let opens = 0;
      return subscribe(push, () => {
        if (opens++ > 0) reload();
      });
    };

  const workflows = createStore<WorkflowEntry[]>({
    load: api.workflows.list,
    connect: stream(api.workflows.subscribe),
  });
  const inventory = createStore<Inventory>({
    load: api.inventory.get,
    connect: stream(api.inventory.subscribe),
  });
  const runs = createStore<RunRecord[]>({
    load: api.runs.list,
    connect: stream(api.runs.subscribe),
  });
  // Derived from the Run history: it can only change when a Run does.
  const approvals = createStore<PendingApproval[]>({
    connect(push) {
      const publish = () => {
        const history = runs.get();
        if (!history) return;
        const next = pendingApprovals(history);
        if (JSON.stringify(next) !== JSON.stringify(approvals.get())) push(next);
      };
      publish();
      return runs.subscribe(publish);
    },
  });
  // Figures over the Run store, so they are fetched again whenever the Run history changes.
  const performance = createStore<Performance>({
    load: api.performance.get,
    connect: (_push, reload) => runs.subscribe(reload),
  });

  // Inline models in Workflow files make Model Profiles too, so they are fetched again whenever a Workflow changes.
  // A change made here is set with `update`.
  const modelProfiles = createStore<ModelProfiles>({
    load: () => api.modelProfiles.list(),
    connect: (_push, reload) => workflows.subscribe(reload),
  });

  // Shipped with Telemachus, so they never change while it runs: fetched once.
  const workflowTemplates = createStore<WorkflowTemplate[]>({
    load: () => api.workflowTemplates.list(),
    connect: () => () => {},
  });

  const benchmarkRuns = createStore<BenchmarkRunRecord[]>({
    load: () => api.benchmarkRuns.list(),
    connect: (push, reload) => stream(api.benchmarkRuns.subscribe)(push, reload),
  });

  return { workflows, inventory, runs, benchmarkRuns, approvals, performance, modelProfiles, workflowTemplates };
}

export type LiveData = ReturnType<typeof createLiveData>;
