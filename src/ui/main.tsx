import "./styles.css";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BenchmarkMode } from "./benchmark-mode.js";
import { onBenchmarkModeRequested } from "./benchmark-view.js";
import { ProvidersProvider } from "./editor/providers.js";
import { useWorkflowDocument } from "./editor/use-workflow-document.js";
import { WorkflowEditor } from "./editor/WorkflowEditor.js";
import { runBlocker } from "./editor/workflow-document.js";
import { useGuide } from "./guide/use-guide.js";
import { ModeToggle, type Mode } from "./mode-toggle.js";
import { RunMode } from "./run-mode.js";
import { SettingsButton } from "./settings/settings-button.js";
import { SettingsView } from "./settings/settings-view.js";
import { useApprovals, useLoadedWorkflows } from "./use-live-data.js";
import { useSetupHash } from "./use-setup-hash.js";

function App() {
  const [mode, setMode] = useState<Mode>("builder");
  const approvals = useApprovals();
  const loadedWorkflows = useLoadedWorkflows();
  // The Run that Benchmark mode asked to be shown, until the mode is switched by hand.
  const [linkedRun, setLinkedRun] = useState<string | null>(null);
  const openRun = (id: string) => {
    setLinkedRun(id);
    setMode("run");
  };
  // Held here so the open Workflow, unsaved edits included, survives switching modes.
  const doc = useWorkflowDocument();
  // Held here for the same reason: the conversation with the Guide survives switching modes.
  const guide = useGuide(doc);
  useEffect(() => {
    document.documentElement.dataset.mode = mode;
  }, [mode]);
  // Builder and Run mode can show a Benchmark Run or a Benchmark Case there.
  useEffect(
    () =>
      onBenchmarkModeRequested(() => {
        setLinkedRun(null);
        setMode("benchmark");
      }),
    [],
  );
  // Read here, so that every mode tells alike whether the open Workflow is measured as it is.
  const setupHash = useSetupHash(doc.id, doc.entry);
  return (
    <ProvidersProvider>
      <main className="app-content docked">
        {mode === "builder" ? (
          <WorkflowEditor doc={doc} guide={guide} setupHash={setupHash} />
        ) : mode === "run" ? (
          <RunMode
            approvals={approvals}
            openWorkflowId={doc.id}
            openLayout={doc.draft?.layout}
            openRunId={linkedRun}
            dirty={doc.dirty}
            onOpenWorkflow={doc.open}
          />
        ) : (
          <BenchmarkMode
            workflows={loadedWorkflows ?? []}
            loaded={!!loadedWorkflows}
            openId={doc.id}
            dirty={doc.dirty}
            setupHash={setupHash}
            onOpenWorkflow={doc.open}
            onOpenRun={openRun}
            onSave={doc.save}
          />
        )}
      </main>
      <SettingsButton />
      <ModeToggle
        mode={mode}
        onChange={(next) => {
          setLinkedRun(null);
          setMode(next);
        }}
        pendingApprovals={approvals.length}
        runDisabled={runBlocker({
          id: doc.id,
          draft: doc.draft,
          problems: doc.problems,
          savedValid: doc.entry?.valid,
        })}
      />
      <SettingsView
        onRename={(from, to) => {
          doc.renameModelProfile(from, to);
          guide.renameModelProfile(from, to);
        }}
      />
    </ProvidersProvider>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
