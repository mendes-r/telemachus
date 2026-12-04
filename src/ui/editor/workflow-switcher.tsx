import { Menu } from "../menu.js";
import { WorkflowList, type WorkflowListProps } from "./workflow-list.js";

/** "new" opens the list with the name field focused. */
export type SwitcherState = "closed" | "list" | "new";

/** The button beside the Workflow name that drops down every Workflow and the form to create one. */
export function WorkflowSwitcher({
  state,
  onState,
  entries,
  openId,
  onOpen,
  onCreate,
}: Omit<WorkflowListProps, "focusNewName"> & { state: SwitcherState; onState: (next: SwitcherState) => void }) {
  return (
    <Menu
      open={state !== "closed"}
      onOpenChange={(next) => onState(next ? "list" : "closed")}
      label="Workflows"
      button={
        <>
          {openId ? "" : "Workflows "}
          <span aria-hidden="true">▾</span>
        </>
      }
    >
      {(close) => (
        <WorkflowList
          entries={entries}
          openId={openId}
          onOpen={(id) => {
            onOpen(id);
            close();
          }}
          onCreate={async (name) => {
            await onCreate(name);
            close();
          }}
          focusNewName={state === "new"}
        />
      )}
    </Menu>
  );
}
