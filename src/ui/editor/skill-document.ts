import type { SkillResource } from "../../engine/index.js";
import { readSkillForEdit } from "../../engine/skill-editing.js";

/** What the skill editor saves: its name, description and body. */
export interface SkillDraft {
  name: string;
  description: string;
  body: string;
}

/**
 * The editing session of one skill in Builder mode: the draft the Designer is changing, and what the file held
 * when the draft was loaded or last saved. Mirrors `workflow-document.ts`, for the same reasons.
 */
export interface SkillDocState {
  /** The open skill's path, or null when none is open. */
  path: string | null;
  draft: SkillDraft | null;
  /** The file's raw content when the draft was loaded or last saved, to tell hand edits from this editor's own saves. */
  fileContent: string;
  dirty: boolean;
  fileChanged: boolean;
  /** False for a multi-line name or description: the editor shows it read-only. */
  editable: boolean;
  reason?: string;
  /** Every path a skill of this name is defined at, this one included, sorted. */
  otherPaths: string[];
  /** Other files in the skill's folder, read-only, never touched by saving. */
  otherFiles: string[];
  message: string;
  failure: string | null;
  /** How many times the draft has been replaced by the file's content. Anything tied to the old draft is stale. */
  loads: number;
}

export const closedSkillDocument: SkillDocState = {
  path: null,
  draft: null,
  fileContent: "",
  dirty: false,
  fileChanged: false,
  editable: true,
  otherPaths: [],
  otherFiles: [],
  message: "",
  failure: null,
  loads: 0,
};

const draftOf = (skill: SkillResource) => {
  const edit = readSkillForEdit(skill.content);
  return {
    name: edit.name,
    description: edit.description,
    body: edit.body,
    editable: edit.editable,
    reason: edit.reason,
  };
};

function load(state: SkillDocState, skill: SkillResource, otherPaths: string[], otherFiles: string[]): SkillDocState {
  const edit = draftOf(skill);
  return {
    path: skill.path,
    draft: { name: edit.name, description: edit.description, body: edit.body },
    fileContent: skill.content,
    dirty: false,
    fileChanged: false,
    editable: edit.editable,
    reason: edit.reason,
    otherPaths,
    otherFiles,
    message: "",
    failure: null,
    loads: state.loads + 1,
  };
}

export type SkillDocEvent =
  /** The Designer opened a skill, or reloaded it from its file. `otherFiles` may arrive later: see `filesListed`. */
  | { type: "opened"; skill: SkillResource; otherPaths: string[]; otherFiles: string[] }
  /** The skill's other folder files arrived from the server, after `opened` rendered without waiting for them. */
  | { type: "filesListed"; path: string; files: string[] }
  | { type: "edited"; draft: SkillDraft }
  /** A save went through: `skill` is the file as saved, `draft` is what was sent. */
  | { type: "saved"; skill: SkillResource; draft: SkillDraft }
  | { type: "refused"; message: string }
  /** The Inventory changed on disk, hand edits included. */
  | { type: "listed"; skills: SkillResource[] }
  | { type: "closed" };

export function reduceSkillDocument(state: SkillDocState, event: SkillDocEvent): SkillDocState {
  switch (event.type) {
    case "opened":
      return load(state, event.skill, event.otherPaths, event.otherFiles);
    case "filesListed":
      return state.path === event.path ? { ...state, otherFiles: event.files } : state;
    case "edited":
      return state.path === null ? state : { ...state, draft: event.draft, dirty: true, failure: null };
    case "saved":
      if (state.path !== event.skill.path) return state;
      return {
        ...state,
        fileContent: event.skill.content,
        // Edits made while the save was in flight are not in the file.
        dirty: JSON.stringify(state.draft) !== JSON.stringify(event.draft),
        fileChanged: false,
        failure: null,
        message: "Saved.",
      };
    case "refused":
      return { ...state, failure: event.message };
    case "listed": {
      if (!state.path) return state;
      const found = event.skills.find((s) => s.path === state.path);
      if (!found || found.content === state.fileContent) return state;
      return state.dirty ? { ...state, fileChanged: true } : load(state, found, state.otherPaths, state.otherFiles);
    }
    case "closed":
      return { ...closedSkillDocument, loads: state.loads + 1 };
  }
}

/** The status the action bar shows for the skill editor. */
export const skillDocumentStatus = (state: SkillDocState) =>
  state.failure ?? (state.dirty ? "Unsaved changes" : state.message);
