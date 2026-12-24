import "./styles.css";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BenchmarkMode } from "./benchmark-mode.js";
import { onBenchmarkModeRequested, setBenchmarkView, WORKFLOW } from "./benchmark-view.js";
import { keepDroppedFilesOut } from "./dropped-files.js";
import { ProvidersProvider } from "./editor/providers.js";
import { useWorkflowDocument } from "./editor/use-workflow-document.js";
import { WorkflowEditor } from "./editor/WorkflowEditor.js";
import { runBlocker } from "./editor/workflow-document.js";
import { useGuide } from "./guide/use-guide.js";
import { ModeToggle, type Mode } from "./mode-toggle.js";
import { NoticeSign } from "./notice-sign.js";
import { RunMode } from "./run-mode.js";
import { retrospectiveChoice } from "./use-retrospectives.js";
import { SettingsButton } from "./settings/settings-button.js";
import { SettingsView } from "./settings/settings-view.js";
import { useApprovals, useLoadedWorkflows } from "./use-live-data.js";
import { useSetupHash } from "./use-setup-hash.js";
import { WorkflowSwitcher } from "./workflow-switcher.js";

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
  // Builder and Run mode can show a Measurement or a Benchmark Case there.
  useEffect(
    () =>
      onBenchmarkModeRequested(() => {
        setLinkedRun(null);
        setMode("benchmark");
      }),
    [],
  );
  // Benchmark mode's bands are the open Workflow's: another one opened, in any mode, closes them.
  useEffect(() => setBenchmarkView(WORKFLOW), [doc.id]);
  // Read here, so that every mode tells alike whether the open Workflow is measured as it is.
  const setupHash = useSetupHash(doc.id, doc.entry);
  return (
    <ProvidersProvider>
      <main className="app-content docked">
        {mode === "builder" ? (
          <WorkflowEditor doc={doc} guide={guide} setupHash={setupHash} />
        ) : mode === "run" ? (
          <RunMode approvals={approvals} openWorkflowId={doc.id} openLayout={doc.draft?.layout} openRunId={linkedRun} />
        ) : (
          <BenchmarkMode
            workflows={loadedWorkflows ?? []}
            openId={doc.id}
            dirty={doc.dirty}
            setupHash={setupHash}
            onOpenRun={openRun}
            onSave={doc.save}
          />
        )}
      </main>
      {/* Rendered once, outside every mode, so they stay put and the switch's thumb can slide across. */}
      <div className="mode-bar">
        <SettingsButton />
        <WorkflowSwitcher
          workflows={loadedWorkflows ?? []}
          loaded={!!loadedWorkflows}
          openId={doc.id}
          dirty={doc.dirty}
          onOpen={doc.open}
          onCreate={async (name, template) => {
            await doc.create(name, template);
            // A new Workflow is built next.
            setLinkedRun(null);
            setMode("builder");
          }}
        />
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
      </div>
      {/* Every mode's messages, in one place. */}
      <NoticeSign />
      <SettingsView
        onRename={(from, to) => {
          doc.renameModelProfile(from, to);
          guide.renameModelProfile(from, to);
          retrospectiveChoice.rename(from, to);
        }}
      />
    </ProvidersProvider>
  );
}

keepDroppedFilesOut(window);
createRoot(document.getElementById("root")!).render(<App />);
