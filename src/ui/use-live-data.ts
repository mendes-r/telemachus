import { useSyncExternalStore } from "react";
import { api } from "./api.js";
import { createLiveData, type Store } from "./live-data.js";

/** The browser's stores. Components read them through the hooks below. */
export const live = createLiveData(api);

const useStore = <T>(store: Store<T>) => useSyncExternalStore(store.subscribe, store.get);

const NONE: never[] = [];

/** The Workspace's Model Profiles. Empty until the first list arrives. */
export const useModelProfiles = () => useStore(live.modelProfiles)?.profiles ?? NONE;
/** The list with why the file can't be read, if it can't. Undefined until it has arrived. */
export const useLoadedModelProfiles = () => useStore(live.modelProfiles);

/** Every Workflow in the Workspace, live. Empty until the first list arrives. */
export const useWorkflows = () => useStore(live.workflows) ?? NONE;
/** The same list, but undefined until it has arrived: for a reader that must tell "none yet" from "not found". */
export const useLoadedWorkflows = () => useStore(live.workflows);
/** The Workflow Templates a new Workflow can start from. Empty until they arrive. */
export const useWorkflowTemplates = () => useStore(live.workflowTemplates) ?? NONE;
/** Undefined until the first Inventory arrives. */
export const useInventory = () => useStore(live.inventory);
/** Run history, newest first, live. Empty until the first list arrives. */
export const useRuns = () => useStore(live.runs) ?? NONE;
/** The same history, but undefined until it has arrived. */
export const useLoadedRuns = () => useStore(live.runs);
/** Runs waiting at an approval Guard, live. */
export const useApprovals = () => useStore(live.approvals) ?? NONE;
/** Undefined until the first figures arrive. They are fetched again whenever a Run changes. */
export const usePerformance = () => useStore(live.performance);
/** Benchmark Run history, newest first, live. Empty until the first list arrives. */
export const useBenchmarkRuns = () => useStore(live.benchmarkRuns) ?? NONE;
