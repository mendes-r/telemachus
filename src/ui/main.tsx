import "./styles.css";
import { useEffect, useReducer, useState } from "react";
import { createRoot } from "react-dom/client";
import { useWorkflowDocument } from "./editor/use-workflow-document.js";
import { WorkflowEditor } from "./editor/WorkflowEditor.js";
import { ModeToggle, type Mode } from "./mode-toggle.js";
import { RunMode } from "./run-mode.js";
import { initialRunMode, runModeReducer } from "./run/run-mode-state.js";
import { useApprovals } from "./use-live-data.js";

function App() {
  const [mode, setMode] = useState<Mode>("builder");
  const approvals = useApprovals();
  // Held here so the open Workflow, unsaved edits included, survives switching modes.
  const doc = useWorkflowDocument();
  // Held here for the same reason: an open Run survives a switch to Builder mode and back.
  const [runMode, dispatch] = useReducer(runModeReducer, initialRunMode);
  const changeMode = (next: Mode) => {
    if (next === "run") dispatch({ type: "enter", builderId: doc.id });
    setMode(next);
  };
  useEffect(() => {
    document.documentElement.dataset.mode = mode;
  }, [mode]);
  return (
    <>
      <main className="app-content docked">
        {mode === "builder" ? (
          <WorkflowEditor doc={doc} />
        ) : (
          <RunMode
            state={runMode}
            dispatch={dispatch}
            approvals={approvals}
            openWorkflowId={doc.id}
            openLayout={doc.draft?.layout}
          />
        )}
      </main>
      <ModeToggle mode={mode} onChange={changeMode} pendingApprovals={approvals.length} />
    </>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
