import type { RunRecord } from "../../engine/index.js";

/** A selected Step. A Visit is named when the selection came from one (Steps taken). */
export interface StepSelection {
  step: string;
  visit?: number;
  transition?: never;
}

/** What is selected on Run mode's graph: a Step or a Transition. */
export type RunSelection = StepSelection | { transition: { from: string; to: string }; step?: never };

/** What each Run Input field holds: a checkbox's state, or the text typed. */
export type InputValues = Record<string, string | boolean>;

/** Run mode's state. It is held by the app, because Run mode is unmounted while Builder mode is shown. */
export interface RunModeState {
  /** The Workflow chosen in the switcher; with a Run open, that Run's Workflow. */
  workflowId: string | null;
  runId: string | null;
  selection: RunSelection | null;
  panelOpen: boolean;
  /** What is filled in for Start Run, per Workflow id. */
  inputs: Record<string, InputValues>;
}

export type RunModeAction =
  | { type: "enter"; builderId: string | null }
  | { type: "choose"; workflowId: string }
  /** `waitingAt` is the Step whose approval the Run is waiting for as it is opened. */
  | { type: "open-run"; runId: string; workflowId: string; waitingAt?: string }
  | { type: "new-run"; workflowId: string; inputs: RunRecord["inputs"] }
  | { type: "select"; selection: RunSelection | null }
  | { type: "panel"; open: boolean }
  | { type: "fill"; workflowId: string; values: InputValues };

export const initialRunMode: RunModeState = {
  workflowId: null,
  runId: null,
  selection: null,
  panelOpen: false,
  inputs: {},
};

const formValues = (inputs: RunRecord["inputs"]): InputValues =>
  Object.fromEntries(Object.entries(inputs).map(([name, v]) => [name, typeof v === "boolean" ? v : String(v)]));

export function runModeReducer(state: RunModeState, action: RunModeAction): RunModeState {
  switch (action.type) {
    case "enter": {
      const workflowId = action.builderId ?? state.workflowId;
      // An open Run stays open. Otherwise Run mode shows what Builder mode has open.
      if (state.runId || workflowId === state.workflowId) return state;
      return { ...state, workflowId, selection: null };
    }
    case "choose":
      return { ...state, workflowId: action.workflowId, runId: null, selection: null };
    case "open-run":
      // The one automatic selection: a Run opened while waiting for approval selects the waiting Step.
      return {
        ...state,
        workflowId: action.workflowId,
        runId: action.runId,
        selection: action.waitingAt ? { step: action.waitingAt } : null,
        panelOpen: true,
      };
    case "new-run":
      return {
        ...state,
        workflowId: action.workflowId,
        runId: null,
        selection: null,
        panelOpen: true,
        inputs: { ...state.inputs, [action.workflowId]: formValues(action.inputs) },
      };
    case "select":
      // As in Builder mode: selecting opens the panel; clearing the selection leaves it as it is.
      return { ...state, selection: action.selection, panelOpen: action.selection ? true : state.panelOpen };
    case "panel":
      return { ...state, panelOpen: action.open };
    case "fill":
      return { ...state, inputs: { ...state.inputs, [action.workflowId]: action.values } };
  }
}
