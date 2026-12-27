import { watch, type FSWatcher } from "node:fs";
import { readdir, readFile, realpath } from "node:fs/promises";
import { join, sep } from "node:path";
import { fixedEnvironment, type Connections, type Environment } from "./connections.js";
import { createProviderCatalog, usabilityText, type ProviderInfo } from "./provider-catalog.js";
import { readMcpServers, type McpServerResource, type ToolListCache } from "./mcp.js";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { ModelSpec } from "./providers.js";
import type { Pricing } from "./measurements.js";
import type { TracerProvider } from "@opentelemetry/api";
import { findPosixShell } from "./shell-tool.js";
import { Telemetry } from "./telemetry.js";
import { RunStore } from "./run-store.js";
import { openCheckpointer } from "./checkpoints.js";
import { aggregatePerformance, type Performance } from "./performance.js";
import { listWorkflowTemplates, type WorkflowTemplate } from "./workflow-templates.js";
import { WorkspaceGit, type Commit } from "./workspace-git.js";
import { uncommittedParts } from "./draft-detection.js";
import { listWorkflowVersions, type WorkflowVersion } from "./workflow-versions.js";
import { listBenchmarks, type BenchmarkSource, type BenchmarkSummary } from "./benchmarks.js";
import { BenchmarkBranch } from "./benchmark-branch.js";
import { readCaseView, type BenchmarkCaseView } from "./benchmark-case-history.js";
import { BenchmarkSharing, type SharingPick, type SharingStatus } from "./benchmark-sharing.js";
import {
  deleteBenchmark,
  deleteBenchmarkCase,
  readBenchmarkDraft,
  setBenchmarkJudges,
  setBenchmarkSettings,
  setCaseCriteria,
  type BenchmarkCaseDraft,
  type BenchmarkDraft,
  type BenchmarkSettingsDoc,
} from "./benchmark-editing.js";
import type { Calibration, LabelGrade } from "./calibration.js";
import { labelTrial, workingCalibration } from "./calibration-labels.js";
import type { TrialKey } from "./measurement-record.js";
import {
  MeasurementService,
  systemClock,
  type Clock,
  type MeasurementHandle,
  type MeasurementRecord,
  type MeasureRequest,
  type BenchmarkCheck,
  type SetupSource,
} from "./measurement-service.js";
import { systemSandbox, type Sandbox } from "./confinement.js";
import {
  discardReference,
  freezeReference,
  gradeReference,
  referenceRequest,
  setReferenceCriteria,
  type ReferenceDeps,
} from "./reference-runs.js";
import { readSetup, type StoredSetup } from "./setup.js";
import type { GuardrailLimits } from "./verdict.js";
import type { BenchmarkResult, StoredComparison } from "./benchmark-results.js";
import { EngineError, Runs, type RunEvent, type RunHandle, type RunRecord } from "./runs.js";
import { isWaitingToBeFrozen, pendingApprovals, type PendingApproval } from "./run-state.js";
import { problemText, validateWorkflow, type ValidationResult } from "./validation.js";
import {
  createWorkflow,
  deleteWorkflow,
  draftEntry,
  listWorkflows,
  parseWorkflow,
  saveWorkflow,
  WORKFLOWS_DIR,
  type WorkflowEntry,
} from "./workflows.js";
import { replacedProfiles, resolveModel, type ModelProfile } from "./model-profile.js";
import { forgetChanges, loadModelProfiles, MODEL_PROFILES_FILE } from "./model-profiles-file.js";
import {
  addModelProfile,
  deleteModelProfile,
  updateModelProfile,
  usesOf,
  type ModelProfileChanges,
  type ModelProfileUse,
  type NewModelProfile,
} from "./model-profiles-edit.js";
import { type SubscriptionProvider, type Workflow } from "./workflow-schema.js";
import type { HostAdapter, HostImage } from "./host.js";
import { askGuide, type GuideAnswer, type GuideListening, type GuideQuestion } from "./guide.js";
import { createSkill, saveSkill, skillSiblingFiles } from "./skills-write.js";
import {
  Retrospectives,
  type RetrospectiveChange,
  type RetrospectiveHandle,
  type RetrospectiveRequest,
  type RunRetrospectives,
} from "./retrospectives.js";
import { RetrospectiveStore } from "./retrospective-store.js";
import { workflowSource } from "./run-sources.js";

export type {
  RetrospectiveChange,
  RetrospectiveHandle,
  RetrospectiveOutcome,
  RetrospectiveProgress,
  RetrospectiveRequest,
  RunRetrospectives,
} from "./retrospectives.js";
export type { Evidence, Retrospective, RetrospectiveFinding } from "./retrospective-report.js";
export type { EvidenceCost } from "./run-times.js";

export type { GuideAnswer, GuideListening, GuideMessage, GuideQuestion } from "./guide.js";
export type { OpenWorkflow } from "./guide-context.js";
export type { WorkflowTemplate } from "./workflow-templates.js";

export type { ProviderInfo } from "./provider-catalog.js";
export type { ModelProfile, ResolvedModel } from "./model-profile.js";
export type { ModelProfileChanges, ModelProfileUse, NewModelProfile } from "./model-profiles-edit.js";

export { BEGIN_MESSAGE, LimitReachedError } from "./host.js";
export { claudeCodeHost } from "./claude-code-host.js";
export { createCopilotHost, type CopilotHostOptions } from "./copilot-host.js";
export type {
  HostAdapter,
  HostImage,
  HostModel,
  HostSession,
  HostStatus,
  HostTool,
  HostUsage,
  ImageRef,
  SessionRequest,
  ToolResult,
} from "./host.js";

export type { ModelSpec } from "./providers.js";
export { createTracerProvider, langfuseExporterConfig } from "./telemetry.js";
export { createChatModel } from "./providers.js";
export type { ProviderValue } from "./provider-catalog.js";
export {
  CONNECTION_VALUES,
  defaultSettingsFile,
  openEnvironment,
  type ConnectionProvider,
  type Connections,
  type Environment,
  type EnvironmentOptions,
  type ValueSource,
} from "./connections.js";
export { EngineError, type EngineErrorCode } from "./runs.js";
export type { Measure, Measurements, ModelPrice, Pricing } from "./measurements.js";
export type { Performance, RunPerformance, StepPerformance } from "./performance.js";
export { questionsOf } from "./runs.js";
export type { OperatorQuestion, QuestionOutcome, RunEvent, RunHandle, RunInputValue, RunRecord } from "./runs.js";
export type { SharingPick, SharingConflict, SharingStatus } from "./benchmark-sharing.js";
export type { BenchmarkSummary, CommandGrader, Grader, JudgeGrader, OutputFieldGrader } from "./benchmarks.js";
export type { ReferenceGrade, ReferenceState } from "./runs.js";
/** The criteria a Run is flagged as a Reference Run with; the Grader is checked when the Run starts. */
export interface ReferenceRequest {
  grader: unknown;
}
export type { CaseCheck, GraderCheck } from "./grader-check.js";
export type { Agreement, Calibration, CalibrationThresholds, JudgeCalibration, LabelGrade } from "./calibration.js";
export { findTrial, type TrialKey } from "./measurement-record.js";
export type { BenchmarkCaseView, CaseRun, CaseTrial } from "./benchmark-case-history.js";
export type { BenchmarkCaseDraft, BenchmarkDraft, BenchmarkSettingsDoc } from "./benchmark-editing.js";
export type { Commit } from "./workspace-git.js";
export type { Clock } from "./measurement-service.js";
export type { StoredSetup } from "./setup.js";
export { systemSandbox, type ConfinedTrial, type Confinement, type Launch, type Sandbox } from "./confinement.js";
export type { BenchmarkResult, ExclusionReason, ResultCase, ResultRef, StoredComparison } from "./benchmark-results.js";
export type {
  BenchmarkCheck,
  MeasurementHandle,
  MeasurementRecord,
  MeasureRequest,
  MeasuredSetup,
  SetupSource,
  Judgement,
  TrialErrorKind,
  TrialRecord,
} from "./measurement-service.js";
export type { Guardrail, GuardrailLimits, GuardrailMeasure, GuardrailName, Reliability } from "./verdict.js";
export type { CaseGrades, Comparison, Verdict, Wins } from "./verdict.js";
export type { DecidedPause, PendingApproval, RunPause, RunState } from "./run-state.js";
export type { WorkflowEntry } from "./workflows.js";
export type { WorkflowChange, WorkflowVersion } from "./workflow-versions.js";
export type { ProblemRule, ValidationResult, WorkflowProblem } from "./validation.js";

import {
  defaultReaders,
  findConflicts,
  type InventoryConflict,
  type InventoryProblem,
  type SkillResource,
  SKIPPED_FOLDERS,
} from "./resources.js";

export type { McpServerResource, McpServerStatus, McpToolInfo } from "./mcp.js";
export type { InventoryConflict, InventoryProblem, SkillResource } from "./resources.js";
export type ChatModelFactory = (spec: ModelSpec) => BaseChatModel;

export interface AgentsMdResource {
  /** Path relative to the Workspace root, POSIX separators. */
  path: string;
  content: string;
}

/** Everything Telemachus found in the Workspace; the agentsMd list is the Workspace Context. */
export interface Inventory {
  agentsMd: AgentsMdResource[];
  skills: SkillResource[];
  mcpServers: McpServerResource[];
  conflicts: InventoryConflict[];
  problems: InventoryProblem[];
}

/** One Model Profile as the settings view and the model dropdowns show it. */
export interface ModelProfileInfo extends ModelProfile {
  /** The Workspace default, which new Steps get. */
  default: boolean;
  /** False for one made from a Step's inline model that is not in the file yet. */
  saved: boolean;
  /** False when it can't be used on this machine. */
  usable: boolean;
  /** Why it can't be used, naming the fix. */
  problem?: string;
  /** The Steps that name it. It can't be deleted while there are any. */
  usedBy: ModelProfileUse[];
}

export interface ModelProfiles {
  profiles: ModelProfileInfo[];
  /** Why `.telemachus/model-profiles.yaml` can't be read; nothing can be changed until it is fixed. */
  problem?: string;
  /**
   * Only in the answer to a change: each Model Profile made from inline models that the change replaced, as [old name,
   * new name]. Drafts that still name the old one name the new one.
   */
  replaced?: [string, string][];
}

export interface RunWorkflow {
  /** The Workflow the Run used, or null when it can't be read back from the Workspace's history. */
  workflow: Workflow | null;
  /** True when the Workflow file has changed since the Run started: edited, committed over, or deleted. */
  changedSince: boolean;
}

export interface Engine {
  readonly workspaceDir: string;
  /** Computes a fresh Inventory snapshot. Snapshots are plain values: later changes never touch one already taken. */
  inventory(): Promise<Inventory>;
  /** Calls `listener` with a new Inventory whenever Resource files change on disk. Returns an unsubscribe function. */
  onInventoryChange(listener: (inventory: Inventory) => void): () => void;
  /** Stops watching the Workspace. */
  close(): Promise<void>;
  workflows(): Promise<WorkflowEntry[]>;
  /**
   * Every supported Provider's label, kind, state and models, cached for about 30 seconds unless `fresh` is asked for.
   * Never calls a model.
   */
  providers(options?: { fresh?: boolean }): Promise<ProviderInfo[]>;
  /** The Workspace's Model Profiles, with whether each can be used here. `fresh` asks the Providers again. */
  modelProfiles(options?: { fresh?: boolean }): Promise<ModelProfiles>;
  /** Writes a new Model Profile. Throws EngineError for an invalid one or a name already taken. */
  addModelProfile(profile: NewModelProfile): Promise<ModelProfiles>;
  /**
   * Changes a Model Profile, or makes it the default. A new name is written into every Step that names it, in every
   * Workflow, in the same save.
   */
  updateModelProfile(name: string, changes: ModelProfileChanges): Promise<ModelProfiles>;
  /** Deletes a Model Profile. Throws EngineError (`model-profile-in-use`), listing the Steps, while any names it. */
  deleteModelProfile(name: string): Promise<ModelProfiles>;
  /** Puts a Designer's question to the Guide. Nothing about it is recorded, traced or written to disk. */
  askGuide(question: GuideQuestion, listening?: GuideListening): Promise<GuideAnswer>;
  /**
   * Creates a Workflow named `name` and returns it: a copy of the Workflow Template `options.template`, or one with
   * a single Step, as the editor's Blank. A blank name takes the Workflow Template's name. Throws EngineError (`unknown-workflow-template`),
   * writing nothing, for an unknown Workflow Template.
   */
  createWorkflow(name: string, options?: { template?: string }): Promise<WorkflowEntry>;
  /** The Workflow Templates shipped with Telemachus, for a Designer to start a Workflow from. */
  listWorkflowTemplates(): Promise<WorkflowTemplate[]>;
  /** Writes a Workflow file. Invalid Workflows are saved too; the returned entry carries their problems. */
  saveWorkflow(workflowId: string, workflow: unknown): Promise<WorkflowEntry>;
  /**
   * Rewrites a skill's SKILL.md in place with a new name, description and body, keeping every other frontmatter
   * line unchanged. Nothing is committed. Throws EngineError (`skill-not-editable`) for a multi-line name or
   * description.
   */
  saveSkill(path: string, fields: { name: string; description: string; body: string }): Promise<SkillResource>;
  /** Other files in a skill's folder, read-only, never touched by `saveSkill`. */
  skillFiles(path: string): Promise<string[]>;
  /**
   * Creates `<location>/<name>/SKILL.md` with an empty body and opens it for editing. Throws EngineError for an
   * invalid name, an unknown location, or a name already used in any known skills location.
   */
  createSkill(fields: { name: string; description: string; location?: string }): Promise<SkillResource>;
  /** Deletes a Workflow file. Throws EngineError if there is no such Workflow. */
  /**
   * Deletes a Workflow's file. A Workflow that has a Benchmark is not deleted until `options.benchmark` says whether the
   * Benchmark is kept on its branch (a Workflow of the same id made later takes it up again) or deleted with it. Throws
   * EngineError `workflow-has-benchmark` when it is not said.
   */
  deleteWorkflow(workflowId: string, options?: { benchmark?: "keep" | "delete" }): Promise<void>;
  /** Calls `listener` with the Workflow list whenever Workflow files change on disk, including hand edits. */
  onWorkflowsChange(listener: (workflows: WorkflowEntry[]) => void): () => void;
  /** Checks a Workflow against the rules and the live Inventory. Undefined if there is no such Workflow. */
  validateWorkflow(workflowId: string): Promise<ValidationResult | undefined>;
  /** The problems `workflow` would have if it were saved as the Workflow `workflowId`: Builder mode's draft. */
  validateDraft(workflowId: string, workflow: unknown): Promise<ValidationResult>;
  /** Validates Inputs and provider keys, then starts a Run in the background. Throws EngineError for fixable problems. */
  startRun(
    workflowId: string,
    inputs: Record<string, unknown>,
    options?: { answering?: boolean; reference?: ReferenceRequest },
  ): Promise<RunHandle>;
  /**
   * Reference Runs that have ended, succeeded or failed, and wait for the Designer to freeze or discard them, newest
   * first. A Reference Run still going is a Run like any other, in `listRuns`.
   */
  referenceRuns(): Promise<RunRecord[]>;
  /**
   * Changes the criteria of a Reference Run that waits, and grades its result again with them. Throws EngineError for a
   * Run that is not one, is not over, is being graded, or whose criteria can't be used.
   */
  setReferenceCriteria(runId: string, grader: unknown): Promise<RunRecord>;
  /**
   * Freezes a waiting Reference Run into a Benchmark Case of its Workflow, with the Designer's grade as its Calibration
   * Label if one is given: one commit on the branch `telemachus/benchmarks`, and the refs
   * `refs/telemachus/cases/<id>/start` and `/result`. Throws EngineError, also while the Run is being graded.
   */
  freezeReferenceRun(runId: string, options?: { label?: LabelGrade }): Promise<BenchmarkCaseDraft>;
  /** Lets go of a waiting Reference Run: nothing is written. Throws EngineError, also while it is being graded. */
  discardReferenceRun(runId: string): Promise<RunRecord>;
  getRun(id: string): Promise<RunRecord | undefined>;
  /**
   * The Workflow Versions of a Workflow, newest first: every commit that changed its file, a skill its Steps declare or
   * a Model Profile they name. Empty if it was never committed. Throws EngineError if there is no such Workflow.
   */
  workflowVersions(workflowId: string): Promise<WorkflowVersion[]>;
  /**
   * The hash of a Workflow's Setup as its files are now, saved or not committed: what a Measurement started now would
   * measure. Throws EngineError if there is no such Workflow.
   */
  workflowSetup(workflowId: string): Promise<{ hash: string }>;
  /** The Workflow a Run used, for drawing its graph. Undefined if there is no such Run. */
  runWorkflow(id: string): Promise<RunWorkflow | undefined>;
  /** Run history, newest first. */
  listRuns(): Promise<RunRecord[]>;
  /**
   * Calls `listener` with the Run history whenever a Run starts or resumes, pauses, finishes, is cancelled or is
   * discarded. Not on every event of a running Run: a Run's own events come from `subscribe`. Returns an unsubscribe function.
   */
  onRunsChange(listener: (runs: RunRecord[]) => void): () => void;
  /** This machine's Connections: every value a Provider's Connection may hold, empty when not set. */
  connections(): Connections;
  /** Saves some of one Provider's Connection values; see `Environment.saveConnection`. */
  saveConnection(provider: string, values: unknown): Connections;
  /** Unified diff of a finished Run's branch against where it started. Throws EngineError if running or discarded. */
  runDiff(id: string): Promise<string>;
  /**
   * Unified diff of a Parallel Path whose work is not on the Run's branch, against where the path started. `first` is its
   * first Step: one of the record's `pathWorktrees`. Throws EngineError as `runDiff` does, or if there is no such path.
   */
  runPathDiff(id: string, first: string): Promise<string>;
  /**
   * Removes a finished Run's worktree and branch, and those left of its Parallel Paths. Telemachus never merges a Run's
   * branch, or pushes it.
   */
  discardRun(id: string): Promise<void>;
  /**
   * A Run's Retrospectives, newest first, and the one being made or the last that failed or was cancelled. What came of
   * an unfinished one is known only until Telemachus closes. Throws EngineError for an unknown Run.
   */
  retrospectives(runId: string): Promise<RunRetrospectives>;
  /**
   * Starts a Retrospective of a finished Run in the background (ADR 0022): a model, through the Model Profile named,
   * examines the Run and proposes changes. It changes nothing of the Run or the Workspace. Throws EngineError for a
   * Trial, a Run that is not finished, a Model Profile that can't be used, or while one is being made for the Run.
   */
  startRetrospective(runId: string, request: RetrospectiveRequest): Promise<RetrospectiveHandle>;
  /** Stops the Retrospective being made for a Run, saving nothing. Throws EngineError if none is. */
  cancelRetrospective(runId: string): Promise<RunRetrospectives>;
  /** Deletes one report. Throws EngineError if the Run has no such Retrospective. */
  deleteRetrospective(runId: string, id: string): Promise<void>;
  /**
   * Calls `listener` whenever a Retrospective of any Run starts, takes a Turn, ends or is deleted. Returns an unsubscribe
   * function.
   */
  onRetrospectives(listener: (change: RetrospectiveChange) => void): () => void;
  /**
   * Takes a finished Run out of history, with its Retrospectives, keeping its branch. Throws EngineError if it is
   * running or paused.
   */
  deleteRun(id: string): Promise<void>;
  /** The approvals Runs wait for, with the Step Output to decide on: several of one Run when Parallel Paths wait. */
  pendingApprovals(): Promise<PendingApproval[]>;
  /**
   * Approves the Output a Run waits on; the Run continues, or does so once no other Parallel Path is running. `step` says
   * whose Output. Throws EngineError if it is not waiting for approval, or if several Steps are and `step` is left out.
   */
  approveRun(id: string, step?: string): Promise<RunHandle>;
  /** Rejects the Output with a comment; the Run goes back into the Step with the comment as feedback. */
  rejectRun(id: string, comment: string, step?: string): Promise<RunHandle>;
  /**
   * Answers the Operator Question a running Run's Step is waiting on, with text, images (each its file as base64) or
   * both. Throws EngineError if it is not waiting for one, or an image can't be given; the question then goes on waiting.
   */
  answerRun(id: string, answer: string, images?: string[]): Promise<void>;
  /** An image of an Answer of an unfinished Run. Undefined once the Run has finished, or Telemachus restarted. */
  answerImage(id: string, image: string): HostImage | undefined;
  /** Says whether the Operator is answering the Run's Operator Questions; off answers waiting ones at once. Throws EngineError if the Run is not running or paused. */
  setRunAnswering(id: string, answering: boolean): Promise<void>;
  /** Re-runs the Step a subscription limit interrupted. Throws EngineError for any other pause or status. */
  resumeRun(id: string, step?: string): Promise<RunHandle>;
  /** Run store figures for the Performance screen: per Run and Step, across Workflow Versions, and approval rejection rates. */
  performance(): Promise<Performance>;
  /** Cancels a running or paused Run and stops its MCP servers. Returns the Run as it ended. */
  cancelRun(id: string): Promise<RunRecord>;
  /** Resolves once no Run is in flight and every Run record is saved. */
  idle(): Promise<void>;
  /** Where the Benchmarks are kept and what is shared of them, as the last fetch left it. No network. */
  benchmarkSharing(): Promise<SharingStatus>;
  /**
   * Fetches `telemachus/benchmarks` from the Workspace's remote, and nothing else, and brings the local branch up to
   * it: moved forward, or combined with a merge commit unless a Case conflicts. An unreachable remote is the status's
   * `problem`, not an error. Called when Benchmark mode opens.
   */
  fetchBenchmarks(): Promise<SharingStatus>;
  /**
   * Pushes `telemachus/benchmarks`, and nothing else, to the Workspace's remote, after fetching and combining. The
   * only push Telemachus makes, and only when the Designer clicks Share. Throws EngineError without a remote, with
   * Cases to pick a side of, or when the remote refuses.
   */
  shareBenchmarks(): Promise<SharingStatus>;
  /** Combines the diverged copies, taking for each conflicting Case (by its `key`) the side picked. */
  resolveBenchmarkConflicts(picks: Record<string, SharingPick>): Promise<SharingStatus>;
  /** The Workflows that have a Benchmark, kept on the branch `telemachus/benchmarks`, each with its Cases. */
  benchmarks(): Promise<BenchmarkSummary[]>;
  /**
   * Runs a Workflow's Benchmark's Grader check and, for the Setup given, the checks that it could be measured on it.
   * It spends nothing. A Measurement runs the same before it starts, its Graders confined the same way: where they
   * can't be, no Grader command is run unless `unconfined`.
   */
  checkGraders(workflowId: string, options?: { setup?: SetupSource; unconfined?: boolean }): Promise<BenchmarkCheck>;
  /**
   * A Workflow's Benchmark as the branch has it, each Benchmark Case with why a Measurement would refuse it. It has
   * no Cases and the default settings until something is written. Throws EngineError for a Workflow that is unknown.
   */
  benchmark(workflowId: string): Promise<BenchmarkDraft>;
  /**
   * One Benchmark Case followed across versions: what its Reference Run did, beside every Measurement's Trials on it,
   * newest first, and the Measurements that left it out. Each says whether the Case has changed since, which a
   * Comparison then leaves out. The Reference Run's numbers are a reference and never enter a Comparison. Throws
   * EngineError for a Case that is not there.
   */
  benchmarkCase(workflowId: string, caseId: string): Promise<BenchmarkCaseView>;
  /** Names the Model Profiles that grade a Benchmark's Judge Grader Cases, in its settings. One commit on the branch. */
  setBenchmarkJudges(workflowId: string, judges: string[]): Promise<BenchmarkDraft>;
  /** Writes a Benchmark's allowed hosts, environment variable names and Trial time limit. One commit on the branch. */
  setBenchmarkSettings(workflowId: string, settings: BenchmarkSettingsDoc): Promise<BenchmarkDraft>;
  /** How far a Benchmark's judges can be trusted, by its Calibration Labels. */
  calibration(workflowId: string): Promise<Calibration>;
  /**
   * Writes a Calibration Label for a Trial of a Measurement into its Benchmark, with a copy of what its judges were
   * shown, and returns the calibration as it then is. One commit on the branch.
   */
  labelTrial(runId: string, trial: TrialKey, label: LabelGrade): Promise<Calibration>;
  /**
   * Changes the criteria of a frozen Benchmark Case and nothing else of it. Measurements made before are excluded from
   * Comparisons on it. One commit on the branch. Throws EngineError for criteria that are not a Grader.
   */
  setBenchmarkCaseCriteria(workflowId: string, caseId: string, grader: unknown): Promise<BenchmarkCaseDraft>;
  /**
   * Deletes a Workflow's Benchmark with all its Benchmark Cases, Calibration Labels and Measurement summaries. Throws
   * EngineError if a Measurement of it is still running.
   */
  deleteBenchmark(workflowId: string): Promise<void>;
  /** Deletes a Benchmark Case and its hidden files. */
  deleteBenchmarkCase(workflowId: string, caseId: string): Promise<void>;
  /** The newest commits of the Workspace, for picking the one a Setup is read from. */
  recentCommits(): Promise<Commit[]>;
  /**
   * Starts a Measurement of one Setup in the background: K Trials on every Benchmark Case, the Workflow as the working
   * copy has it, committed or not. It compares nothing. When it finishes it keeps a summary on the
   * Benchmark's branch, for `compareMeasurements`. Throws EngineError for a Workflow with no Benchmark or an invalid
   * one, a Workflow that does not match the Benchmark, a budget that could not be enforced, or a Grader that fails the Grader check.
   */
  measureBenchmark(request: MeasureRequest): Promise<MeasurementHandle>;
  /** The summaries of finished Measurements of one Setup, newest first: one Workflow's, or every Workflow's. */
  benchmarkResults(workflowId?: string): Promise<BenchmarkResult[]>;
  benchmarkResult(id: string): Promise<BenchmarkResult | undefined>;
  /**
   * Sets two stored Measurements of the same Benchmark side by side, with the Margin (0.1 by default) and Guardrails
   * given now, and keeps the Comparison. A Comparison made again keeps the earlier one. Pairs only Benchmark Cases and
   * Graders whose hashes match; the rest are `excluded`. Throws EngineError for an unknown result, a Benchmark that
   * differs, the same Measurement twice, or a value out of range.
   */
  compareMeasurements(request: {
    baseline: string;
    candidate: string;
    margin?: number;
    guardrails?: GuardrailLimits;
  }): Promise<StoredComparison>;
  /** Every stored Comparison, newest first. */
  benchmarkComparisons(): Promise<StoredComparison[]>;
  benchmarkComparison(id: string): Promise<StoredComparison | undefined>;
  /**
   * Stops a Measurement: no more Trials start, running ones finish, and the verdict covers the completed ones.
   * Returns the record as it stands. Throws EngineError if it is not running here.
   */
  stopMeasurement(id: string): Promise<MeasurementRecord>;
  /**
   * Deletes a finished Measurement: its summary on the Benchmarks branch (a local commit, never pushed), the
   * Comparisons that use it, its record and the Trial detail it kept. Calibration Labels stay. Returns the ids of the
   * Comparisons deleted. Throws EngineError if it is unknown, or still measuring.
   */
  deleteMeasurement(id: string): Promise<{ comparisons: string[] }>;
  /**
   * Deletes every Measurement of one Workflow and the Comparisons that use them, as `deleteMeasurement` does, with one
   * commit on the Benchmarks branch. Refused, deleting nothing, while any is measuring (EngineError). Benchmark Cases
   * and Calibration Labels stay. Returns the ids deleted.
   */
  deleteMeasurements(workflowId: string): Promise<{ measurements: string[]; comparisons: string[] }>;
  getMeasurement(id: string): Promise<MeasurementRecord | undefined>;
  /** The Setup a Measurement measured, as it was kept when it started; undefined when nothing was kept. */
  measurementSetup(id: string): Promise<StoredSetup | undefined>;
  /** Measurement history, newest first. */
  listMeasurements(): Promise<MeasurementRecord[]>;
  /** Calls `listener` with the history whenever a Measurement changes. Returns an unsubscribe function. */
  onMeasurements(listener: (runs: MeasurementRecord[]) => void): () => void;
  /** Replays a Run's events, then streams new ones. Returns an unsubscribe function. */
  subscribe(id: string, listener: (event: RunEvent) => void): Promise<() => void>;
}

export interface EngineOptions {
  workspaceDir: string;
  chatModelFactory: ChatModelFactory;
  /** Host adapters for the subscription Providers. A Provider without one can't be used. */
  hosts?: Partial<Record<SubscriptionProvider, HostAdapter>>;
  /** Used for the API Providers' model lists. Defaults to the global fetch. */
  fetch?: typeof fetch;
  /** How long an API Provider's model list may take. Defaults to 5 seconds. */
  modelListTimeoutMs?: number;
  /** The merged environment and this machine's Connections, from `openEnvironment`. */
  environment?: Environment;
  /** Without `environment`: the values used to find model provider keys. Defaults to process.env. */
  env?: Record<string, string | undefined>;
  /** USD per million tokens by model name, used to compute cost. Unlisted models cost 0. */
  pricing?: Pricing;
  /** Where GenAI spans go. Omit for no tracing. */
  tracerProvider?: TracerProvider;
  /** Locates a POSIX shell for shell-granting Steps. Defaults to /bin/sh, or Git Bash on Windows. */
  findShell?: () => string | undefined;
  /** From 0 to 1, for the order of a Measurement's Trials. Defaults to Math.random. */
  random?: () => number;
  /** What a Measurement waits by, at a subscription limit and for a Trial's time limit. Defaults to the real time. */
  clock?: Clock;
  /** What confines a Measurement's Trials. Defaults to the operating system's sandbox. */
  sandbox?: Sandbox;
  /**
   * For tests only: accepts Workflows that start Parallel Paths, and checks the shape of these. Everyone else has them
   * refused as not supported yet, until Run mode can show them.
   */
  allowParallelPaths?: boolean;
}

async function findAgentsMd(root: string, rel = ""): Promise<string[]> {
  const entries = await readdir(join(root, rel), { withFileTypes: true });
  const found: string[] = [];
  for (const entry of entries) {
    const childRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!SKIPPED_FOLDERS.has(entry.name)) found.push(...(await findAgentsMd(root, childRel)));
    } else if (entry.isFile() && entry.name === "AGENTS.md") {
      found.push(childRel);
    }
  }
  return found;
}

/** The skills whose files are in `root`, and not merely linked from it. */
async function skillsWithin(root: string, skills: SkillResource[]): Promise<SkillResource[]> {
  const base = await realpath(root);
  const real = await Promise.all(skills.map((s) => realpath(join(root, s.path)).catch(() => "")));
  return skills.filter((_, i) => real[i]!.startsWith(`${base}${sep}`));
}

export async function openEngine(options: EngineOptions): Promise<Engine> {
  const { workspaceDir } = options;
  const environment = options.environment ?? fixedEnvironment(options.env ?? process.env);
  const env = environment.values;
  const mcpCache: ToolListCache = new Map();
  const listeners = new Set<(inventory: Inventory) => void>();
  let watcher: FSWatcher | undefined;
  let timer: NodeJS.Timeout | undefined;
  let closed = false;
  let lastPublished: string | undefined;

  const refresh = async () => {
    try {
      const inventory = await computeInventory();
      const serialized = JSON.stringify(inventory);
      if (closed || serialized === lastPublished) return;
      lastPublished = serialized;
      for (const l of [...listeners]) l(inventory);
    } catch {
      // A file vanished mid-scan; the change that caused it schedules another refresh.
    }
  };
  const schedule = (file: string | null) => {
    if (file && file.split(/[\\/]/).some((part) => SKIPPED_FOLDERS.has(part))) return;
    clearTimeout(timer);
    timer = setTimeout(() => void refresh(), 100);
  };
  const startWatching = () => {
    watcher = watch(workspaceDir, { recursive: true }, (_event, file) => schedule(file?.toString() ?? null));
    watcher.on("error", () => {});
    // Catch edits made before the OS watcher was fully established.
    schedule(null);
  };

  // Workflow files live under .telemachus, which the Inventory watcher skips; this one watches only them.
  const wfListeners = new Set<(workflows: WorkflowEntry[]) => void>();
  let wfWatcher: FSWatcher | undefined;
  let wfTimer: NodeJS.Timeout | undefined;
  let wfLast: string | undefined;
  const wfRefresh = async () => {
    try {
      const list = await workflows();
      const serialized = JSON.stringify(list);
      if (closed || serialized === wfLast) return;
      wfLast = serialized;
      for (const l of [...wfListeners]) l(list);
    } catch {
      // A file vanished mid-read; the change that caused it schedules another refresh.
    }
  };
  const wfSchedule = (file: string | null) => {
    const path = file?.replaceAll("\\", "/");
    if (path && !path.startsWith(WORKFLOWS_DIR) && path !== MODEL_PROFILES_FILE) return;
    clearTimeout(wfTimer);
    wfTimer = setTimeout(() => void wfRefresh(), 100);
  };
  const startWatchingWorkflows = () => {
    // Watch the Workspace root, not the directory: it may not exist yet.
    wfWatcher = watch(workspaceDir, { recursive: true }, (_e, file) => wfSchedule(file?.toString() ?? null));
    wfWatcher.on("error", () => {});
    // Catch edits made before the OS watcher was fully established; also publishes the current list once.
    wfSchedule(null);
  };

  // `dir` is the Workspace, or a Trial repository, which a Trial reads in its place.
  const readAgentsMd = async (dir = workspaceDir): Promise<AgentsMdResource[]> => {
    const paths = (await findAgentsMd(dir)).sort();
    return Promise.all(paths.map(async (path) => ({ path, content: await readFile(join(dir, path), "utf8") })));
  };
  const readSkills = async (dir = workspaceDir): Promise<SkillResource[]> => {
    const results = await Promise.all(defaultReaders.map((r) => r.read(dir)));
    return results
      .flatMap((r) => r.resources)
      .filter((r): r is SkillResource => r.kind === "skill")
      .sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path));
  };

  async function computeInventory(): Promise<Inventory> {
    {
      const agentsMd = await readAgentsMd();
      const mcp = await readMcpServers(workspaceDir, env, { cache: mcpCache });
      const results = await Promise.all(defaultReaders.map((r) => r.read(workspaceDir)));
      const resources = results.flatMap((r) => r.resources);
      const skills = resources
        .filter((r): r is SkillResource => r.kind === "skill")
        .sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path));
      const problems = [...results.flatMap((r) => r.problems), ...mcp.problems].sort((a, b) =>
        a.path.localeCompare(b.path),
      );
      return {
        agentsMd,
        skills,
        mcpServers: mcp.mcpServers,
        conflicts: [...findConflicts(resources), ...mcp.conflicts].sort((a, b) => a.name.localeCompare(b.name)),
        problems,
      };
    }
  }

  const inventory = computeInventory;
  const catalog = createProviderCatalog({
    env,
    sourceOf: environment.sourceOf,
    hosts: options.hosts,
    chatModelFactory: options.chatModelFactory,
    pricing: options.pricing,
    fetch: options.fetch,
    modelListTimeoutMs: options.modelListTimeoutMs,
  });
  /** Why each Model Profile a Workflow uses can't be used, by name. */
  const unusableProfiles = async (wf: Workflow, profiles: ModelProfile[]) => {
    const problems: Record<string, { problem: string; detail?: string }> = {};
    for (const step of wf.steps) {
      const resolved = resolveModel(profiles, step.model);
      if (!resolved || problems[resolved.profile]) continue;
      const { usable, problem, detail } = await catalog.modelUsability(resolved);
      if (!usable && problem) problems[resolved.profile] = { problem, detail };
    }
    return problems;
  };
  const modelProfiles = async (options: { fresh?: boolean } = {}): Promise<ModelProfiles> => {
    const loaded = await loadModelProfiles(workspaceDir);
    const profiles = loaded.profiles.map(async ({ name, provider, model, saved }) => {
      // Without `from`, which is the engine's own business.
      const p = { name, provider, model, saved };
      const usability = await catalog.modelUsability(p, options);
      const problem = usabilityText(usability);
      return {
        ...p,
        default: p.name === loaded.default,
        usable: usability.usable,
        ...(problem ? { problem } : {}),
        usedBy: usesOf(loaded, p),
      };
    });
    return { profiles: await Promise.all(profiles), ...(loaded.problem ? { problem: loaded.problem } : {}) };
  };
  /** Makes a change to the Model Profiles, and answers with them and the names the change replaced. */
  const changingProfiles = async (change: () => Promise<void>): Promise<ModelProfiles> => {
    const before = (await loadModelProfiles(workspaceDir)).profiles;
    await change();
    const after = await modelProfiles();
    const replaced = replacedProfiles(before, after.profiles);
    return replaced.length > 0 ? { ...after, replaced } : after;
  };
  /** Applies the Inventory-aware rules to an entry: the one validation that the list, the editor and Runs all share. */
  const withInventory = async (
    entry: WorkflowEntry,
    configOnly = false,
    dir = workspaceDir,
  ): Promise<WorkflowEntry> => {
    const wf = entry.workflow;
    if (!wf) return entry;
    const servers = [...new Set(wf.steps.flatMap((s) => s.mcpTools.map((t) => t.server)))];
    const mcpServers = servers.length
      ? (await readMcpServers(dir, env, { only: servers, cache: mcpCache, configOnly })).mcpServers
      : [];
    const skills = (await readSkills(dir)).map((s) => s.name);
    const { profiles, problem } = await loadModelProfiles(dir);
    const issues = validateWorkflow(
      wf,
      {
        skills,
        mcpServers,
        modelProfiles: profiles,
        ...(problem ? { modelProfilesProblem: problem } : {}),
        unusableProfiles: await unusableProfiles(wf, profiles),
      },
      profiles,
      { allowParallelPaths: options.allowParallelPaths },
    );
    const { problems: _p, issues: _i, ...rest } = entry;
    return issues.length === 0
      ? { ...rest, valid: true }
      : { ...rest, valid: false, problems: issues.map(problemText), issues };
  };
  const workflows = async () => Promise.all((await listWorkflows(workspaceDir)).map((e) => withInventory(e)));
  const workflowEntry = async (id: string, configOnly = false, dir = workspaceDir) => {
    const entry = (await listWorkflows(dir)).find((w) => w.id === id);
    return entry && withInventory(entry, configOnly, dir);
  };
  /** The problems of an entry, the file's or a draft's: one entry point, through the same Inventory-aware rules. */
  const validationOf = (entry: WorkflowEntry): ValidationResult => {
    if (!entry.workflow) {
      const problems = (entry.problems ?? []).map((message) => ({ rule: "invalid-file" as const, message }));
      return { valid: false, problems };
    }
    return { valid: entry.valid, problems: entry.issues ?? [] };
  };
  const validate = async (id: string): Promise<ValidationResult | undefined> => {
    const entry = await workflowEntry(id);
    return entry && validationOf(entry);
  };
  const runListeners = new Set<(runs: RunRecord[]) => void>();
  let publishing = false;
  let republish = false;
  // Changes that arrive while the list is being read are folded into one more publish, so listeners see the latest.
  const publishRuns = async () => {
    if (closed || runListeners.size === 0) return;
    if (publishing) {
      republish = true;
      return;
    }
    publishing = true;
    try {
      do {
        republish = false;
        const list = await runs.list();
        if (closed) return;
        for (const l of [...runListeners]) l(list);
      } while (republish);
    } catch {
      // A Run file vanished mid-read; the change that caused it publishes again.
    } finally {
      publishing = false;
    }
  };
  const git = new WorkspaceGit(workspaceDir);
  const findShell = options.findShell ?? (() => findPosixShell());
  const branch = new BenchmarkBranch(workspaceDir);
  const sharing = new BenchmarkSharing(workspaceDir, branch);
  const benchmarkSource: BenchmarkSource = {
    workspaceDir,
    git,
    branch,
    inputsOf: async (id) => {
      const entry = (await listWorkflows(workspaceDir)).find((w) => w.id === id);
      return entry?.workflow?.inputs;
    },
  };
  const referenceDeps: ReferenceDeps = {
    source: benchmarkSource,
    catalog,
    findShell,
  };
  const runs = new Runs({
    gradeReference: (record) => gradeReference(referenceDeps, record),
    changed: () => void publishRuns(),
    store: new RunStore(workspaceDir),
    git,
    env,
    catalog,
    telemetry: new Telemetry(options.tracerProvider),
    workspaceDir,
    source: (repository) => {
      const dir = repository === undefined ? workspaceDir : join(workspaceDir, repository);
      return {
        // A Run starts the servers itself and checks their tools then, so validation here does not start them too.
        workflow: (id) => workflowEntry(id, true, dir),
        modelProfiles: () => loadModelProfiles(dir),
        // Not inventory(): that would start every MCP server, and a Run starts only the ones its Steps use.
        workspaceContext: () => readAgentsMd(dir),
        // A Trial can point a skill file anywhere: one that leads out of its Trial repository is not its skill.
        skills: async () => (repository === undefined ? readSkills() : skillsWithin(dir, await readSkills(dir))),
        dir,
      };
    },
    skillResources: () => readSkills(),
    findShell,
    openCheckpointer: () => openCheckpointer(workspaceDir),
    deleting: (id, deleteRecord) => retrospectives.deleteWith(id, deleteRecord),
  });
  const retrospectives = new Retrospectives({
    run: (id) => runs.get(id),
    store: new RetrospectiveStore(workspaceDir),
    catalog,
    profiles: async () => (await loadModelProfiles(workspaceDir)).profiles,
    git,
    agentsMd: () => findAgentsMd(workspaceDir),
    workspaceDir,
    hasBenchmark: async (id) => (await listBenchmarks(benchmarkSource)).some((b) => b.id === id),
  });
  const removeBenchmark = async (id: string) => {
    const going = (await measurements.list()).some((r) => r.benchmark === id && r.status === "running");
    if (going)
      throw new EngineError(
        "benchmark-measuring",
        `A Measurement of "${id}" is still running: stop it before deleting the Benchmark.`,
      );
    await deleteBenchmark(benchmarkSource, id);
  };
  const benchmarkListeners = new Set<(runs: MeasurementRecord[]) => void>();
  const knownWorkflow = async (id: string) => {
    if (!(await listWorkflows(workspaceDir)).some((w) => w.id === id))
      throw new EngineError("unknown-workflow", `No Workflow "${id}" in this Workspace`);
  };
  const measurements = new MeasurementService({
    branch,
    source: benchmarkSource,
    clock: options.clock ?? systemClock,
    random: options.random ?? Math.random,
    workspaceDir,
    git,
    runs,
    findShell,
    sandbox: options.sandbox ?? systemSandbox(),
    catalog,
    uncommitted: async (file) =>
      uncommittedParts({ git, skillResources: () => readSkills() }, file, await loadModelProfiles(workspaceDir)),
    workflow: async (id) => (await listWorkflows(workspaceDir)).find((w) => w.id === id),
    changed: (list) => {
      for (const l of [...benchmarkListeners]) l(list);
    },
  });
  await runs.recover();
  await measurements.recover();
  return {
    workspaceDir,
    inventory,
    workflows,
    providers: (opts) => catalog.list(opts),
    modelProfiles,
    addModelProfile: (profile) => changingProfiles(() => addModelProfile(workspaceDir, profile)),
    updateModelProfile: (name, changes) =>
      changingProfiles(async () => {
        await updateModelProfile(workspaceDir, name, changes);
        // A change to one that is not saved yet touches no file, so the watcher says nothing.
        if (wfWatcher) wfSchedule(null);
      }),
    deleteModelProfile: (name) => changingProfiles(() => deleteModelProfile(workspaceDir, name)),
    connections: () => environment.connections(),
    saveConnection(provider, values) {
      const saved = environment.saveConnection(provider, values);
      // What was learnt about the Providers was learnt with the old values.
      catalog.forget();
      if (wfWatcher) wfSchedule(null);
      return saved;
    },
    // Not inventory(): that also reads AGENTS.md, which the Guide is not given.
    askGuide: (question, listening) =>
      askGuide(
        catalog,
        async () => ({
          skills: await readSkills(),
          mcpServers: (await readMcpServers(workspaceDir, env, { cache: mcpCache })).mcpServers,
        }),
        async () => (await loadModelProfiles(workspaceDir)).profiles,
        question,
        listening,
      ),
    createWorkflow: async (name, options) => withInventory(await createWorkflow(workspaceDir, name, options)),
    listWorkflowTemplates,
    saveWorkflow: async (id, doc) => withInventory(await saveWorkflow(workspaceDir, id, doc)),
    deleteWorkflow: async (id, options) => {
      const entry = (await listWorkflows(workspaceDir)).find((w) => w.id === id);
      if (!entry) throw new EngineError("unknown-workflow", `No Workflow "${id}"`);
      if ((await listBenchmarks(benchmarkSource)).some((b) => b.id === id)) {
        if (options?.benchmark === undefined)
          throw new EngineError(
            "workflow-has-benchmark",
            `Workflow "${id}" has a Benchmark: say whether to keep it or delete it with the Workflow.`,
          );
        if (options.benchmark === "delete") await removeBenchmark(id);
      }
      await deleteWorkflow(workspaceDir, id);
    },
    saveSkill: async (path, fields) => {
      await saveSkill(workspaceDir, path, fields);
      const found = (await readSkills()).find((s) => s.path === path);
      if (!found) throw new EngineError("unknown-skill", `No skill file "${path}"`);
      return found;
    },
    skillFiles: (path) => skillSiblingFiles(workspaceDir, path),
    createSkill: async (fields) => {
      const { path } = await createSkill(workspaceDir, fields);
      const found = (await readSkills()).find((s) => s.path === path);
      if (!found) throw new EngineError("unknown-skill", `No skill file "${path}"`);
      return found;
    },
    onWorkflowsChange(listener) {
      wfListeners.add(listener);
      if (!wfWatcher && !closed) startWatchingWorkflows();
      return () => void wfListeners.delete(listener);
    },
    validateWorkflow: validate,
    validateDraft: async (id, doc) =>
      validationOf(await withInventory(draftEntry(id, doc, (await loadModelProfiles(workspaceDir)).profiles))),
    startRun: async (id, inputs, { reference, ...options } = {}) =>
      runs.start(id, inputs, {
        ...options,
        ...(reference ? { reference: await referenceRequest(referenceDeps, id, reference) } : {}),
      }),
    referenceRuns: async () => (await runs.list()).filter(isWaitingToBeFrozen),
    setReferenceCriteria: async (id, grader) =>
      (await runs.changeReference(id, (record) => setReferenceCriteria(referenceDeps, record, grader))).record,
    freezeReferenceRun: async (id, options) => {
      const { record, result } = await runs.changeReference(id, (r) => freezeReference(referenceDeps, r, options));
      const { cases } = await readBenchmarkDraft(benchmarkSource, record.workflowId);
      return cases.find((c) => c.id === result)!;
    },
    discardReferenceRun: async (id) => (await runs.changeReference(id, discardReference)).record,
    getRun: (id) => runs.get(id),
    workflowVersions: async (id) => {
      const entry = (await listWorkflows(workspaceDir)).find((w) => w.id === id);
      if (!entry?.file) throw new EngineError("unknown-workflow", `No Workflow "${id}" in this Workspace`);
      return listWorkflowVersions(git, entry.file);
    },
    workflowSetup: async (id) => {
      const entry = (await listWorkflows(workspaceDir)).find((w) => w.id === id);
      if (!entry?.file) throw new EngineError("unknown-workflow", `No Workflow "${id}" in this Workspace`);
      return { hash: (await readSetup(workspaceDir, entry.file)).hash };
    },
    runWorkflow: async (id) => {
      const record = await runs.get(id);
      if (!record) return undefined;
      // A Draft has no commit to read back from, so it was snapshotted at start.
      if (record.draft) return { workflow: record.draftWorkflow ?? null, changedSince: false };
      const found = await workflowSource(git, record);
      if (!found) return { workflow: null, changedSince: false };
      const { file, source } = found;
      // Deleted, edited or committed over since: the graph still shows what the Run used, and says so. By its text, as
      // the Run's Workflow Version may be a commit that never touched the file.
      // A Trial ran the Workflow Version it was given, older ones included: nothing changed under it.
      const changedSince =
        !record.trial && ((await git.fileVersion(file)).draft || (await git.fileAt("HEAD", file)) !== source);
      const { profiles } = await loadModelProfiles(workspaceDir);
      return { workflow: parseWorkflow(record.workflowId, source, profiles).workflow ?? null, changedSince };
    },
    listRuns: () => runs.list(),
    onRunsChange(listener) {
      runListeners.add(listener);
      return () => void runListeners.delete(listener);
    },
    runDiff: (id) => runs.diff(id),
    runPathDiff: (id, first) => runs.pathDiff(id, first),
    discardRun: (id) => runs.discard(id),
    deleteRun: (id) => runs.delete(id),
    retrospectives: (id) => retrospectives.list(id),
    startRetrospective: (id, request) => retrospectives.start(id, request),
    cancelRetrospective: (id) => retrospectives.cancel(id),
    deleteRetrospective: (id, retrospective) => retrospectives.remove(id, retrospective),
    onRetrospectives: (listener) => retrospectives.follow(listener),
    pendingApprovals: async () => pendingApprovals(await runs.list()),
    approveRun: (id, step) => runs.approve(id, step),
    resumeRun: (id, step) => runs.resume(id, step),
    answerRun: (id, answer, images) => runs.answer(id, answer, images),
    answerImage: (id, image) => runs.image(id, image),
    setRunAnswering: (id, answering) => runs.setAnswering(id, answering),
    rejectRun: (id, comment, step) => runs.reject(id, comment, step),
    performance: async () => aggregatePerformance(await runs.list(), { langfuseBaseUrl: env.LANGFUSE_BASE_URL }),
    cancelRun: (id) => runs.cancel(id),
    idle: async () => {
      // A Measurement starts Runs, so it ends first.
      await measurements.idle();
      await runs.idle();
    },
    benchmarkSharing: () => sharing.status(),
    fetchBenchmarks: () => sharing.fetch(),
    shareBenchmarks: () => sharing.share(),
    resolveBenchmarkConflicts: (picks) => sharing.resolve(picks),
    benchmarks: () => listBenchmarks(benchmarkSource),
    checkGraders: (id, options) => measurements.check(id, options),
    benchmark: async (id) => {
      await knownWorkflow(id);
      return readBenchmarkDraft(benchmarkSource, id);
    },
    benchmarkCase: async (id, caseId) => readCaseView(benchmarkSource, id, caseId, await measurements.list()),
    setBenchmarkJudges: async (id, judges) => {
      await knownWorkflow(id);
      return setBenchmarkJudges(benchmarkSource, id, judges);
    },
    setBenchmarkSettings: async (id, settings) => {
      await knownWorkflow(id);
      return setBenchmarkSettings(benchmarkSource, id, settings);
    },
    calibration: async (id) => {
      await knownWorkflow(id);
      return workingCalibration(benchmarkSource, id);
    },
    labelTrial: async (runId, trial, label) =>
      labelTrial(benchmarkSource, await measurements.get(runId), runId, trial, label),
    setBenchmarkCaseCriteria: (id, caseId, grader) => setCaseCriteria(benchmarkSource, id, caseId, grader),
    deleteBenchmark: removeBenchmark,
    deleteBenchmarkCase: (id, caseId) => deleteBenchmarkCase(benchmarkSource, id, caseId),
    recentCommits: () => git.commitsTouching(["."], 50),
    measureBenchmark: (request) => measurements.measure(request),
    benchmarkResults: (workflowId) => measurements.benchmarkResults(workflowId),
    benchmarkResult: (id) => measurements.benchmarkResult(id),
    compareMeasurements: (request) => measurements.compare(request),
    benchmarkComparisons: () => measurements.benchmarkComparisons(),
    benchmarkComparison: (id) => measurements.benchmarkComparison(id),
    stopMeasurement: (id) => measurements.stop(id),
    deleteMeasurement: (id) => measurements.remove(id),
    deleteMeasurements: (workflowId) => measurements.removeAll(workflowId),
    getMeasurement: (id) => measurements.get(id),
    measurementSetup: (id) => measurements.setup(id),
    listMeasurements: () => measurements.list(),
    onMeasurements(listener) {
      benchmarkListeners.add(listener);
      return () => void benchmarkListeners.delete(listener);
    },
    subscribe: (id, listener) => runs.subscribe(id, listener),
    onInventoryChange(listener) {
      listeners.add(listener);
      if (!watcher && !closed) startWatching();
      return () => void listeners.delete(listener);
    },
    async close() {
      closed = true;
      clearTimeout(timer);
      watcher?.close();
      listeners.clear();
      clearTimeout(wfTimer);
      wfWatcher?.close();
      wfListeners.clear();
      runListeners.clear();
      benchmarkListeners.clear();
      await retrospectives.close();
      measurements.close();
      runs.close();
      forgetChanges(workspaceDir);
      await Promise.all(Object.values(options.hosts ?? {}).map((h) => h.close?.()));
    },
  };
}
