import { useState } from "react";
import { createRoot } from "react-dom/client";
import { WorkflowEditor } from "./editor/WorkflowEditor.js";
import { InventoryScreen } from "./inventory.js";
import { ModeToggle, type Mode } from "./mode-toggle.js";
import { PerformanceScreen } from "./performance.js";
import { RunMode } from "./run-mode.js";

function App() {
  const [mode, setMode] = useState<Mode>("builder");
  return (
    <main style={{ fontFamily: "system-ui", margin: "1rem 2rem" }}>
      <header style={{ display: "flex", gap: "1rem", alignItems: "center" }}>
        <h1>Telemachus</h1>
        <ModeToggle mode={mode} onChange={setMode} />
      </header>
      {mode === "builder" ? (
        <>
          <InventoryScreen />
          <WorkflowEditor />
        </>
      ) : (
        <>
          <RunMode />
          <section aria-label="Performance">
            <h2>Performance</h2>
            <PerformanceScreen />
          </section>
        </>
      )}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
