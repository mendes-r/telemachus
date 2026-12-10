import "./styles.css";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { useWorkflowDocument } from "./editor/use-workflow-document.js";
import { WorkflowEditor } from "./editor/WorkflowEditor.js";
import { runBlocker } from "./editor/workflow-document.js";
import { useGuide } from "./guide/use-guide.js";
import { ModeToggle, type Mode } from "./mode-toggle.js";
import { RunMode } from "./run-mode.js";
import { useApprovals } from "./use-live-data.js";

/** Stands in until the settings view exists: replace it with whatever opens that view. */
const openSettings = () =>
  window.alert("There is no settings view yet. Model Profiles are in .telemachus/model-profiles.yaml.");

function App() {
  const [mode, setMode] = useState<Mode>("builder");
  const approvals = useApprovals();
  // Held here so the open Workflow, unsaved edits included, survives switching modes.
  const doc = useWorkflowDocument();
  // Held here for the same reason: the conversation with the Guide survives switching modes.
  const guide = useGuide(doc);
  useEffect(() => {
    document.documentElement.dataset.mode = mode;
  }, [mode]);
  return (
    <>
      <main className="app-content docked">
        {mode === "builder" ? (
          <WorkflowEditor doc={doc} guide={guide} />
        ) : (
          <RunMode
            approvals={approvals}
            openWorkflowId={doc.id}
            openLayout={doc.draft?.layout}
            onOpenSettings={openSettings}
          />
        )}
      </main>
      <ModeToggle
        mode={mode}
        onChange={setMode}
        pendingApprovals={approvals.length}
        runDisabled={runBlocker({
          id: doc.id,
          draft: doc.draft,
          problems: doc.problems,
          savedValid: doc.entry?.valid,
        })}
      />
    </>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
