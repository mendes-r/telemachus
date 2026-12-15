import { emptyMeasure, type Measure } from "./measurements.js";
import type { ResolvedModel } from "./model-profile.js";
import type { RunRecord, RunStatus } from "./runs.js";

export interface StepPerformance extends Measure {
  traceUrl?: string;
}

export interface RunPerformance {
  runId: string;
  workflowId: string;
  workflowName: string;
  startedAt: string;
  status: RunStatus;
  draft: boolean;
  workflowVersion?: string;
  /** By Step id, what each Step ran on. Absent for Runs recorded before Model Profiles. */
  models?: Record<string, ResolvedModel>;
  total: Measure;
  steps: Record<string, StepPerformance>;
  /** Langfuse trace of the Run; only when Langfuse is configured and the Run was traced. */
  traceUrl?: string;
}

/**
 * Mean figures over the succeeded, non-Draft Runs of one Workflow Version that ran on the same models. Runs recorded
 * when a repointed Model Profile made no new Workflow Version give one Version several of these.
 */
export interface VersionPerformance {
  version: string;
  /** What the Steps ran on, as the latest of these Runs recorded it. Absent for Runs recorded before Model Profiles. */
  models?: Record<string, ResolvedModel>;
  runCount: number;
  firstRunAt: string;
  lastRunAt: string;
  mean: Measure;
  steps: Record<string, Measure>;
}

export interface WorkflowPerformance {
  workflowId: string;
  workflowName: string;
  /** Newest first, by each Version's latest Run. */
  versions: VersionPerformance[];
}

/** The Operator's decisions at one approval Guard (the Transition leaving `step`), over all Runs of a Workflow. */
export interface GuardPerformance {
  workflowId: string;
  workflowName: string;
  step: string;
  approved: number;
  rejected: number;
  rejectionRate: number;
}

export interface Performance {
  /** Every Run, newest first, Draft Runs included and flagged. */
  runs: RunPerformance[];
  /** Comparisons across Workflow Versions. Draft Runs and Runs that did not succeed are left out. */
  workflows: WorkflowPerformance[];
  /** Rejection rate per approval Guard. */
  guards: GuardPerformance[];
}

const MEASURE_KEYS = Object.keys(emptyMeasure()) as (keyof Measure)[];

function meanMeasure(measures: Measure[]): Measure {
  const mean = emptyMeasure();
  for (const key of MEASURE_KEYS) mean[key] = measures.reduce((sum, m) => sum + m[key], 0) / (measures.length || 1);
  return mean;
}

function versionPerformance(version: string, runs: RunPerformance[]): VersionPerformance {
  const stepIds = [...new Set(runs.flatMap((r) => Object.keys(r.steps)))];
  const steps: Record<string, Measure> = {};
  for (const id of stepIds) {
    const seen = runs.flatMap((r) => (r.steps[id] ? [r.steps[id]] : []));
    steps[id] = meanMeasure(seen);
  }
  const times = runs.map((r) => r.startedAt).sort();
  const latest = runs.find((r) => r.startedAt === times[times.length - 1])!;
  return {
    version,
    ...(latest.models ? { models: latest.models } : {}),
    runCount: runs.length,
    firstRunAt: times[0],
    lastRunAt: times[times.length - 1],
    mean: meanMeasure(runs.map((r) => r.total)),
    steps,
  };
}

function groupBy<T, K>(items: T[], key: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return groups;
}

/** The same for two Runs whose Steps ran on the same Providers and models, whatever their Model Profiles are called. */
const modelsKey = (models: RunPerformance["models"] = {}) =>
  JSON.stringify(
    Object.entries(models)
      .map(([step, { provider, model }]) => [step, provider, model])
      .sort(),
  );

function compareVersions(runs: RunPerformance[]): WorkflowPerformance[] {
  const comparable = runs.filter((r) => !r.draft && r.status === "succeeded" && r.workflowVersion);
  const byWorkflow = groupBy(comparable, (r) => r.workflowId);
  return [...byWorkflow].map(([workflowId, wfRuns]) => ({
    workflowId,
    workflowName: wfRuns[0].workflowName,
    versions: [...groupBy(wfRuns, (r) => `${r.workflowVersion} ${modelsKey(r.models)}`).values()]
      .map((group) => versionPerformance(group[0].workflowVersion!, group))
      .sort((a, b) => b.lastRunAt.localeCompare(a.lastRunAt)),
  }));
}

function runPerformance(r: RunRecord, langfuseBaseUrl?: string): RunPerformance {
  const traceUrl =
    langfuseBaseUrl && r.traceId ? `${langfuseBaseUrl.replace(/\/+$/, "")}/trace/${r.traceId}` : undefined;
  const steps: Record<string, StepPerformance> = {};
  for (const [id, m] of Object.entries(r.measurements.steps)) {
    const span = r.stepSpans?.[id];
    steps[id] = {
      // A Step recorded before the split has no inherited tokens: all of its input tokens were its own.
      ...m,
      ownInputTokens: m.ownInputTokens ?? m.inputTokens,
      inheritedInputTokens: m.inheritedInputTokens ?? 0,
      ...(traceUrl && span ? { traceUrl: `${traceUrl}?observation=${span}` } : {}),
    };
  }
  return {
    runId: r.id,
    workflowId: r.workflowId,
    workflowName: r.workflowName,
    startedAt: r.startedAt,
    status: r.status,
    draft: r.draft === true,
    ...(r.workflowVersion ? { workflowVersion: r.workflowVersion } : {}),
    ...(r.models ? { models: r.models } : {}),
    total: { ...emptyMeasure(), ...r.measurements.total },
    steps,
    ...(traceUrl ? { traceUrl } : {}),
  };
}

function guardPerformance(records: RunRecord[]): GuardPerformance[] {
  const guards = new Map<string, GuardPerformance>();
  for (const r of records)
    for (const a of r.approvals ?? []) {
      const key = JSON.stringify([r.workflowId, a.step]);
      const g = guards.get(key) ?? {
        workflowId: r.workflowId,
        workflowName: r.workflowName,
        step: a.step,
        approved: 0,
        rejected: 0,
        rejectionRate: 0,
      };
      g[a.decision]++;
      g.rejectionRate = g.rejected / (g.approved + g.rejected);
      guards.set(key, g);
    }
  return [...guards.values()].sort((a, b) => a.workflowId.localeCompare(b.workflowId) || a.step.localeCompare(b.step));
}

/** Aggregates the Run store's records into the figures the Performance screen shows. Reads nothing else. */
export function aggregatePerformance(records: RunRecord[], options: { langfuseBaseUrl?: string } = {}): Performance {
  const runs = records.map((r) => runPerformance(r, options.langfuseBaseUrl));
  return { runs, workflows: compareVersions(runs), guards: guardPerformance(records) };
}
