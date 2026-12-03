import "./styles.css";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { WorkflowEditor } from "./editor/WorkflowEditor.js";
import { ModeContext, type Mode } from "./mode-toggle.js";
import { RunMode } from "./run-mode.js";
import { useApprovals } from "./use-live-data.js";

function App() {
  const [mode, setMode] = useState<Mode>("builder");
  const approvals = useApprovals();
  useEffect(() => {
    document.documentElement.dataset.mode = mode;
  }, [mode]);
  return (
    <ModeContext.Provider value={{ mode, onChange: setMode, pendingApprovals: approvals.length }}>
      <main className="app-content docked">
        {mode === "builder" ? <WorkflowEditor /> : <RunMode approvals={approvals} />}
      </main>
    </ModeContext.Provider>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
