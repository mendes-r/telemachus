import "./styles.css";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { WorkflowEditor } from "./editor/WorkflowEditor.js";
import { ModeToggle, type Mode } from "./mode-toggle.js";
import { RunMode, usePendingApprovals } from "./run-mode.js";

function App() {
  const [mode, setMode] = useState<Mode>("builder");
  const approvals = usePendingApprovals();
  useEffect(() => {
    document.documentElement.dataset.mode = mode;
  }, [mode]);
  return (
    <>
      <header className="app-bar">
        <h1>Telemachus</h1>
        <ModeToggle mode={mode} onChange={setMode} pendingApprovals={approvals.length} />
      </header>
      <main className="app-content docked">
        {mode === "builder" ? <WorkflowEditor /> : <RunMode approvals={approvals} />}
      </main>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
