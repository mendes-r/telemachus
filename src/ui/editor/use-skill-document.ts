import { useEffect, useReducer } from "react";
import type { SkillResource } from "../../engine/index.js";
import { api, errorMessage } from "../api.js";
import { live, useInventory } from "../use-live-data.js";
import { closedSkillDocument, reduceSkillDocument, skillDocumentStatus, type SkillDraft } from "./skill-document.js";

/**
 * Builder mode's skill editor: the skill open for editing, its draft, whether it is saved, and what the file on
 * disk is doing. The rules live in `reduceSkillDocument`; this wires them to the server. Creating a skill is done
 * through `api.skills.create` directly by the caller, then `openSkill` with the result.
 */
export function useSkillDocument() {
  const inventory = useInventory();
  const [state, dispatch] = useReducer(reduceSkillDocument, closedSkillDocument);

  // The Inventory changes on disk, hand edits included: the open skill may need reloading, or flagging if it has edits.
  useEffect(() => {
    if (inventory) dispatch({ type: "listed", skills: inventory.skills });
  }, [inventory]);

  // Opens at once with the skill's own content; the other files in its folder follow when the server answers, so
  // opening a skill never waits on a request.
  function openSkill(skill: SkillResource) {
    const all = inventory?.skills ?? [skill];
    const otherPaths = all
      .filter((s) => s.name === skill.name)
      .map((s) => s.path)
      .sort();
    dispatch({ type: "opened", skill, otherPaths, otherFiles: [] });
    api.skills
      .files(skill.path)
      .then((files) => dispatch({ type: "filesListed", path: skill.path, files }))
      .catch(() => {});
  }

  function open(path: string) {
    const skill = inventory?.skills.find((s) => s.path === path);
    if (skill) openSkill(skill);
  }

  async function save() {
    const { path, draft } = state;
    if (!path || !draft) return;
    try {
      const saved = await api.skills.save(path, draft);
      // Shown at once wherever the Inventory is read, without waiting for the file watcher.
      live.inventory.update((inv) =>
        inv ? { ...inv, skills: inv.skills.map((s) => (s.path === path ? saved : s)) } : inv!,
      );
      dispatch({ type: "saved", skill: saved, draft });
    } catch (e) {
      dispatch({ type: "refused", message: errorMessage(e) });
    }
  }

  return {
    path: state.path,
    draft: state.draft,
    dirty: state.dirty,
    fileChanged: state.fileChanged,
    editable: state.editable,
    reason: state.reason,
    otherPaths: state.otherPaths,
    otherFiles: state.otherFiles,
    status: skillDocumentStatus(state),
    loads: state.loads,
    open,
    openSkill,
    edit: (draft: SkillDraft) => dispatch({ type: "edited", draft }),
    reload: () => {
      const skill = inventory?.skills.find((s) => s.path === state.path);
      if (skill) openSkill(skill);
    },
    save,
    close: () => dispatch({ type: "closed" }),
  };
}

export type SkillDocument = ReturnType<typeof useSkillDocument>;
